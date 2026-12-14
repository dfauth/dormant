const { useState, useEffect, useMemo, useRef, useCallback } = React;
const {
  ComposedChart, Bar, Line, XAxis, YAxis, Area, ReferenceLine,
  CartesianGrid, Tooltip, ResponsiveContainer
} = Recharts;

// Simple moving average: null until the first full window is available
const computeSMA = (values, period) => {
  const result = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) {
      sum -= values[i - period];
    }
    if (i >= period - 1) {
      result[i] = sum / period;
    }
  }
  return result;
};

// Exponential moving average: seeded with the SMA of the first window
const computeEMA = (values, period) => {
  const k = 2 / (period + 1);
  const result = new Array(values.length).fill(null);
  if (values.length < period) return result;
  let ema = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  result[period - 1] = ema;
  for (let i = period; i < values.length; i++) {
    ema = (values[i] - ema) * k + ema;
    result[i] = ema;
  }
  return result;
};

// Custom recharts shape rendering a single candlestick.
// recharts passes y = pixel of the high and height = pixels covering low..high
// (dataKey is the [low, high] pair), so the body can be derived from that range.
const CandlestickShape = ({ x, y, width, height, payload }) => {
  if (!payload) return null;
  const { open, high, low, close } = payload;
  if (high == null || low == null) return null;

  const bullish = close >= open;
  const color = bullish ? "#22c55e" : "#ef4444";
  const wickX = x + width / 2;

  // Doji / flat day: no height to scale against, draw the wick only
  if (high === low) {
    return (
      <g>
        <line x1={x} y1={y} x2={x + width} y2={y} stroke={color} strokeWidth={1} />
      </g>
    );
  }

  const topY = y;
  const totalH = Math.abs(height);
  const scale = totalH / (high - low);
  const bodyTop = topY + (high - Math.max(open, close)) * scale;
  const bodyH = Math.max(Math.abs(open - close) * scale, 1);

  return (
    <g>
      <line x1={wickX} y1={topY} x2={wickX} y2={topY + totalH} stroke={color} strokeWidth={1} />
      <rect x={x} y={bodyTop} width={width} height={bodyH} fill={color} />
    </g>
  );
};

// Custom tooltip showing the full OHLCV record plus any moving averages.
// Moving averages are stored under their label as the data key, e.g. "SMA 20".
// On days with trades the panel is tinted and edged by the trade side so the
// trade detail stands out from a regular price tooltip.
const ChartTooltip = ({ active, payload }) => {
  if (!active || !payload || !payload.length) return null;
  const d = payload[0] && payload[0].payload;
  if (!d) return null;

  const maRows = Object.keys(d)
    .filter(k => /^(SMA|EMA) \d+$/.test(k) && d[k] != null)
    .map(k => [k, d[k].toFixed(2)]);

  const dayTrades = d.trades || [];
  const hasBuy = dayTrades.some(t => t.side !== "SELL");
  const hasSell = dayTrades.some(t => t.side === "SELL");
  const tradeRows = dayTrades.map(t => [
    (t.side === "BUY" ? "Buy " : "Sell ") + t.size,
    `@ ${t.price.toFixed(2)}` + (t.cost != null && !isNaN(t.cost) ? ` | cost ${t.cost.toFixed(2)}` : "")
  ]);

  const holdingRows = d.positionValue != null
    ? [["Holding", `${d.shares} sh | ${formatMoney(d.positionValue)}`]]
    : [];

  const rows = [
    ["Date", d.date],
    ["Open", d.open.toFixed(2)],
    ["High", d.high.toFixed(2)],
    ["Low", d.low.toFixed(2)],
    ["Close", d.close.toFixed(2)],
    ["Volume", formatVolume(d.volume)],
    ...holdingRows,
    ...maRows,
    ...tradeRows
  ];

  // Trade days get a tinted panel with a coloured accent edge
  const accent = hasBuy && hasSell ? "#f59e0b" : hasSell ? "#dc2626" : "#16a34a";
  const tradeStyle = dayTrades.length
    ? { borderLeft: `4px solid ${accent}`, background: hasBuy && hasSell ? "#fffbeb" : hasSell ? "#fef2f2" : "#f0fdf4" }
    : {};

  return (
    <div style={{
      background: "#ffffff",
      border: "1px solid #cbd5e1",
      borderRadius: "6px",
      padding: "8px 12px",
      fontSize: "12px",
      color: "#1e293b",
      lineHeight: 1.8,
      boxShadow: "0 2px 8px rgba(0,0,0,0.15)",
      ...tradeStyle
    }}>
      {rows.map(([label, value], i) => (
        <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: "24px" }}>
          <span style={{ color: "#64748b" }}>{label}</span>
          <span style={{ fontWeight: 500 }}>{value}</span>
        </div>
      ))}
    </div>
  );
};

// Compact tooltip for the position value panel: market value vs cost basis,
// with the running profit/loss coloured green (in profit) or red (loss).
const PositionTooltip = ({ active, payload }) => {
  if (!active || !payload || !payload.length) return null;
  const d = payload[0] && payload[0].payload;
  if (!d || d.positionValue == null) return null;

  const pl = d.positionValue - d.basis;
  const plColor = pl >= 0 ? "#16a34a" : "#dc2626";

  const rows = [
    ["Date", d.date],
    ["Shares", String(d.shares)],
    ["Market value", formatMoney(d.positionValue)],
    ["Cost basis", formatMoney(d.basis)]
  ];

  return (
    <div style={{
      background: "#ffffff",
      border: "1px solid #cbd5e1",
      borderLeft: `4px solid ${plColor}`,
      borderRadius: "6px",
      padding: "8px 12px",
      fontSize: "12px",
      color: "#1e293b",
      lineHeight: 1.8,
      boxShadow: "0 2px 8px rgba(0,0,0,0.15)"
    }}>
      {rows.map(([label, value], i) => (
        <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: "24px" }}>
          <span style={{ color: "#64748b" }}>{label}</span>
          <span style={{ fontWeight: 500 }}>{value}</span>
        </div>
      ))}
      <div style={{ display: "flex", justifyContent: "space-between", gap: "24px" }}>
        <span style={{ color: "#64748b" }}>{pl >= 0 ? "Profit" : "Loss"}</span>
        <span style={{ fontWeight: 600, color: plColor }}>
          {pl >= 0 ? "+" : "-"}{formatMoney(Math.abs(pl))}
        </span>
      </div>
    </div>
  );
};

// Compact volume formatting: 12,345 -> 12.3K, 1,234,567 -> 1.2M
const formatVolume = (v) => {
  if (v == null || isNaN(v)) return "";
  if (v >= 1e9) return (v / 1e9).toFixed(2) + "B";
  if (v >= 1e6) return (v / 1e6).toFixed(2) + "M";
  if (v >= 1e3) return (v / 1e3).toFixed(1) + "K";
  return String(v);
};

const formatMoney = (v) => (v < 0 ? "-$" : "$") + formatVolume(Math.abs(v));

// Trade markers: triangles drawn just below the low (BUY) / above the high (SELL).
// recharts calls the shape for every row, including ones where the dataKey is
// null — those must render nothing or they pile up along the axis.
const BuyMarkerShape = ({ x, y, width, payload }) => {
  if (!payload || payload.buyY == null) return null;
  const cx = x + width / 2;
  const h = Math.max(width, 6);
  return (
    <polygon
      points={`${cx},${y} ${cx - h / 2},${y + h} ${cx + h / 2},${y + h}`}
      fill="#16a34a"
    />
  );
};

const SellMarkerShape = ({ x, y, width, payload }) => {
  if (!payload || payload.sellY == null) return null;
  const cx = x + width / 2;
  const h = Math.max(width, 6);
  return (
    <polygon
      points={`${cx},${y} ${cx - h / 2},${y - h} ${cx + h / 2},${y - h}`}
      fill="#dc2626"
    />
  );
};

// Color palette for moving average lines, assigned in the order they were added
const MA_COLORS = ["#2563eb", "#f59e0b", "#10b981", "#a855f7", "#ef4444", "#0ea5e9", "#f97316", "#14b8a6"];
const maColor = (idx) => MA_COLORS[idx % MA_COLORS.length];

// Zoom / pan behaviour
const MIN_WINDOW_DAYS = 5;
const ZOOM_FACTOR = 1.2;
// Chart margins from commonMargins, used to map cursor pixels to the plot area
const PLOT_LEFT = 56;
const PLOT_RIGHT = 24;
const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

const PriceChart = ({
  market = "ASX",
  code = "BHP",
  tenor = "1Y",
  authToken,
  pricesEndpoint = "http://localhost:8081/api/prices",
  positionsEndpoint = "http://localhost:8081/api/positions",
  height = 420,
  volumeHeight = 160,
  positionHeight = 140,
  movingAverages = [],
  showPositions = false
}) => {
  const [prices, setPrices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setError(null);

      try {
        const headers = new Headers();
        if (authToken) {
          headers.append("Authorization", `Bearer ${authToken}`);
        }

        const url = `${pricesEndpoint}/${encodeURIComponent(code)}?market=${encodeURIComponent(market)}&tenor=${encodeURIComponent(tenor)}`;
        const response = await fetch(url, { headers, credentials: "include" });

        if (!response.ok) {
          if (response.status === 401 || response.status === 403) {
            throw new Error(`Not authorized (${response.status}). Check your login token.`);
          }
          throw new Error(`Failed to fetch prices: ${response.status}`);
        }

        const data = await response.json();
        if (!cancelled) {
          setPrices(Array.isArray(data) ? data : []);
          setLoading(false);
        }
      } catch (e) {
        if (!cancelled) {
          setError(e.message);
          setPrices([]);
          setLoading(false);
        }
      }
    };

    load();
    return () => { cancelled = true; };
  }, [pricesEndpoint, authToken, market, code, tenor]);

  // ---- Positions & trades (optional) ----
  const [positions, setPositions] = useState([]);
  const [positionsLoading, setPositionsLoading] = useState(false);
  const [positionsError, setPositionsError] = useState(null);

  useEffect(() => {
    if (!showPositions) {
      setPositions([]);
      setPositionsError(null);
      setPositionsLoading(false);
      return undefined;
    }

    let cancelled = false;

    const load = async () => {
      setPositionsLoading(true);
      setPositionsError(null);

      try {
        const headers = new Headers();
        if (authToken) {
          headers.append("Authorization", `Bearer ${authToken}`);
        }

        // marketCode path segment, e.g. /api/positions/ASX:BHP
        const url = `${positionsEndpoint}/${encodeURIComponent(`${market}:${code}`)}`;
        const response = await fetch(url, { headers, credentials: "include" });

        if (!response.ok) {
          if (response.status === 401 || response.status === 403) {
            throw new Error(`Not authorized (${response.status}). Check your login token.`);
          }
          throw new Error(`Failed to fetch positions: ${response.status}`);
        }

        const data = await response.json();
        if (!cancelled) {
          setPositions(Array.isArray(data) ? data : []);
          setPositionsLoading(false);
        }
      } catch (e) {
        if (!cancelled) {
          setPositionsError(e.message);
          setPositions([]);
          setPositionsLoading(false);
        }
      }
    };

    load();
    return () => { cancelled = true; };
  }, [showPositions, positionsEndpoint, authToken, market, code]);

  // Flatten trades across all positions of this security, sorted by date
  const trades = useMemo(() => {
    const all = [];
    (positions || []).forEach(p => {
      (p.trades || []).forEach(t => {
        const size = Number(t.size);
        const price = parseFloat(t.price);
        const parsedCost = parseFloat(t.cost);
        all.push({
          date: t.date,
          side: t.side,
          size,
          price,
          // Fall back to size x price when the backend doesn't supply cost
          cost: isFinite(parsedCost) ? parsedCost : size * price
        });
      });
    });
    return all.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }, [positions]);

  const tradesByDate = useMemo(() => {
    const map = {};
    trades.forEach(t => {
      (map[t.date] = map[t.date] || []).push(t);
    });
    return map;
  }, [trades]);

  const hasTrades = showPositions && !positionsLoading && !positionsError && trades.length > 0;

  // Numeric chart data, ordered by date ascending (server already sorts, but be safe)
  const maDefs = (movingAverages || []).filter(ma => ma && Number(ma.period) > 0);

  const chartData = useMemo(() => {
    const clean = (prices || [])
      .slice()
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .map(p => ({
        date: p.date,
        open: parseFloat(p.open),
        high: parseFloat(p.high),
        low: parseFloat(p.low),
        close: parseFloat(p.close),
        volume: Number(p.volume)
      }))
      .filter(p => !isNaN(p.open) && !isNaN(p.high) && !isNaN(p.low) && !isNaN(p.close));

    const closes = clean.map(p => p.close);
    const series = maDefs.map(({ type, period }) =>
      type === "EMA" ? computeEMA(closes, period) : computeSMA(closes, period)
    );

    // Running position: cumulative signed size and signed cost from all trades
    // up to each day. Signed cost means SELLs subtract their proceeds, so after
    // a full exit the residual basis equals the realised profit/loss.
    let ti = 0;
    let shares = 0;
    let basis = 0;
    let prevAbove = false;

    return clean.map((p, i) => {
      while (ti < trades.length && trades[ti].date <= p.date) {
        const t = trades[ti];
        if (t.side === "SELL") {
          shares -= t.size;
          basis -= t.cost;
        } else {
          shares += t.size;
          basis += t.cost;
        }
        ti++;
      }
      const positionValue = shares * p.close;
      const pl = positionValue - basis;
      // Split into profit (market value above cost basis) and loss segments.
      // No open position (shares 0) draws nothing. The row after a colour
      // crossing keeps the previous colour so the two series meet instead of
      // leaving a gap at the sign change.
      const positionValueAbove = shares !== 0 && (pl >= 0 || prevAbove) ? positionValue : null;
      const positionValueBelow = shares !== 0 && pl < 0 ? positionValue : null;
      prevAbove = positionValueAbove !== null;
      const row = {
        ...p,
        highLow: [p.low, p.high],
        trades: tradesByDate[p.date] || [],
        shares,
        positionValue,
        basis,
        positionValueAbove,
        positionValueBelow
      };
      maDefs.forEach(({ type, period }, idx) => {
        row[`${type} ${period}`] = series[idx][i];
      });
      return row;
    });
  }, [prices, movingAverages, trades, tradesByDate]);

  // ---- Zoom & pan ----
  // view holds the visible window as indices into chartData; null = show everything
  const containerRef = useRef(null);
  const dragRef = useRef(null);
  const [view, setView] = useState(null);

  // Reset the window whenever new data arrives (code, market or tenor change)
  useEffect(() => {
    setView(null);
  }, [prices]);

  const total = chartData.length;

  // Resolve the effective window, guarding against stale indices
  const window_ = useMemo(() => {
    if (!view || total === 0) return { start: 0, end: total - 1 };
    const size = clamp(view.end - view.start + 1, 1, total);
    const start = clamp(view.start, 0, total - size);
    return { start, end: start + size - 1 };
  }, [view, total]);

  const visibleData = useMemo(
    () => chartData.slice(window_.start, window_.end + 1),
    [chartData, window_]
  );

  // Y domain for the candlestick chart: pad the low..high range by 4%.
  // Computed from the visible window so the axis rescales when zoomed.
  const priceDomain = useMemo(() => {
    if (!visibleData.length) return ["auto", "auto"];
    const lows = visibleData.map(d => d.low);
    const highs = visibleData.map(d => d.high);
    const min = Math.min(...lows);
    const max = Math.max(...highs);
    const pad = (max - min) * 0.04 || max * 0.04 || 1;
    return [min - pad, max + pad];
  }, [visibleData]);

  // Volume domain: pad by 8% so tall bars don't touch the top
  const volumeDomain = useMemo(() => {
    if (!visibleData.length) return [0, "auto"];
    const max = Math.max(...visibleData.map(d => d.volume));
    return [0, max * 1.08 || 1];
  }, [visibleData]);

  // Position value domain: include zero and the cost basis line so both the
  // market value curve and the break-even reference stay in view
  const positionDomain = useMemo(() => {
    const vals = [];
    visibleData.forEach(d => {
      if (d.positionValue != null && !isNaN(d.positionValue)) vals.push(d.positionValue);
      if (d.basis != null && !isNaN(d.basis)) vals.push(d.basis);
    });
    if (!vals.length) return [0, 1];
    const min = Math.min(0, ...vals);
    const max = Math.max(0, ...vals);
    const pad = (max - min) * 0.1 || 1;
    return [min - pad, max + pad];
  }, [visibleData]);

  // Trade marker Y positions: just below the low (BUY) / above the high (SELL).
  // Derived after the price domain so markers never shift the axis. The offset
  // is half the domain padding (4%) so markers stay inside the domain and are
  // never clamped onto the plot edge.
  const markedData = useMemo(() => {
    if (!hasTrades) return visibleData;
    const lo = priceDomain[0];
    const hi = priceDomain[1];
    const pad = (hi - lo) * 0.02;
    return visibleData.map(d => {
      const ts = d.trades || [];
      if (!ts.length) return d;
      const row = { ...d };
      if (ts.some(t => t.side !== "SELL")) row.buyY = d.low - pad;
      if (ts.some(t => t.side === "SELL")) row.sellY = d.high + pad;
      return row;
    });
  }, [visibleData, priceDomain, hasTrades]);

  const zoomAt = useCallback((factor, anchorFrac) => {
    setView(prev => {
      const cur = prev && total > 0
        ? prev
        : { start: 0, end: total - 1 };
      const size = cur.end - cur.start + 1;
      if (total <= MIN_WINDOW_DAYS) return cur;
      const newSize = clamp(Math.round(size * factor), MIN_WINDOW_DAYS, total);
      if (newSize === size) return cur;
      // Keep the day under the cursor (anchorFrac across the plot) fixed on screen
      const anchor = cur.start + anchorFrac * (size - 1);
      const start = clamp(Math.round(anchor - anchorFrac * (newSize - 1)), 0, total - newSize);
      return { start, end: start + newSize - 1 };
    });
  }, [total]);

  // Mouse wheel zoom: zoom out on scroll down, in on scroll up, anchored at the cursor.
  // Needs a non-passive listener so preventDefault can stop the page scrolling.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;

    const onWheel = (e) => {
      if (!e.deltaY || total === 0) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const plotWidth = rect.width - PLOT_LEFT - PLOT_RIGHT;
      const frac = clamp((e.clientX - rect.left - PLOT_LEFT) / plotWidth, 0, 1);
      zoomAt(e.deltaY > 0 ? ZOOM_FACTOR : 1 / ZOOM_FACTOR, frac);
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [total, zoomAt]);

  // Drag to pan when zoomed in
  const onDragStart = (e) => {
    const size = window_.end - window_.start + 1;
    if (size >= total) return;
    dragRef.current = { clientX: e.clientX, start: window_.start, end: window_.end };
  };

  const onDragMove = (e) => {
    if (!dragRef.current || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const plotWidth = rect.width - PLOT_LEFT - PLOT_RIGHT;
    const size = dragRef.current.end - dragRef.current.start + 1;
    const pxPerDay = plotWidth / size;
    const dayShift = Math.round((dragRef.current.clientX - e.clientX) / pxPerDay);
    if (dayShift === 0) return;
    const start = clamp(dragRef.current.start + dayShift, 0, total - size);
    setView({ start, end: start + size - 1 });
  };

  const onDragEnd = () => {
    dragRef.current = null;
  };

  const windowSize = window_.end - window_.start + 1;
  const zoomed = windowSize < total;

  // ---- Horizontal scrollbar ----
  const scrollbarRef = useRef(null);
  // Last scrollLeft we wrote programmatically, so the scroll handler can
  // distinguish our own sync writes from user scrolling
  const lastScrollLeftRef = useRef(0);

  // Keep the scrollbar position in sync when the window moves via wheel or drag
  useEffect(() => {
    const el = scrollbarRef.current;
    if (!el || !zoomed || total <= 0) return;
    const scrollLeftMax = el.scrollWidth - el.clientWidth;
    if (scrollLeftMax <= 0) return;
    const target = (window_.start / (total - windowSize)) * scrollLeftMax;
    if (Math.abs(el.scrollLeft - target) > 1) {
      el.scrollLeft = target;
    }
    // Always record the actual position so the scroll handler can tell our
    // sync writes apart from user scrolling, even when no write was needed
    lastScrollLeftRef.current = el.scrollLeft;
  }, [window_.start, windowSize, total, zoomed]);

  // Scrolling the scrollbar pans the visible window
  const onScrollbarScroll = () => {
    const el = scrollbarRef.current;
    if (!el || total <= 0) return;
    if (Math.abs(el.scrollLeft - lastScrollLeftRef.current) < 1) return;
    const scrollLeftMax = el.scrollWidth - el.clientWidth;
    if (scrollLeftMax <= 0) return;
    const start = clamp(Math.round((el.scrollLeft / scrollLeftMax) * (total - windowSize)), 0, total - windowSize);
    if (start !== window_.start) {
      setView({ start, end: start + windowSize - 1 });
    }
  };

  // Thin out date labels so they don't overlap (based on the visible window)
  const tickInterval = Math.max(1, Math.floor(visibleData.length / 10));

  if (loading) {
    return <div className="price-chart-status">Loading prices for {code}...</div>;
  }
  if (error) {
    return <div className="price-chart-status price-chart-error">Error: {error}</div>;
  }
  if (!chartData.length) {
    return <div className="price-chart-status">No price data available for {market}:{code}.</div>;
  }

  const commonMargins = { top: 16, right: 24, bottom: 0, left: 56 };

  return (
    <div
      ref={containerRef}
      className={"price-chart-container" + (zoomed ? " price-chart-zoomed" : "")}
      onMouseDown={onDragStart}
      onMouseMove={onDragMove}
      onMouseUp={onDragEnd}
      onMouseLeave={onDragEnd}
    >
      <div className="price-chart-header">
        <h3>{market}:{code} <span className="price-chart-tenor">({tenor})</span></h3>
        <span className="price-chart-summary">
          {windowSize === total
            ? `${total} days | last close ${chartData[total - 1].close.toFixed(2)}`
            : `${visibleData[0].date} to ${visibleData[visibleData.length - 1].date} (${windowSize} of ${total} days) | scroll to zoom, drag or scrollbar to pan`}
          {showPositions && positionsLoading && " | loading positions..."}
          {showPositions && positionsError && ` | positions: ${positionsError}`}
          {hasTrades && ` | ${trades.length} trade${trades.length === 1 ? "" : "s"}`}
          {showPositions && !positionsLoading && !positionsError && !trades.length && ` | no positions for ${market}:${code}`}
        </span>
      </div>

      {/* Candlestick (OHLC) chart. XAxis labels are hidden here and shown on the
          volume chart below so the two charts read as one stacked panel. */}
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={markedData} margin={commonMargins} syncId="price-chart">
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
          <XAxis
            dataKey="date"
            stroke="#94a3b8"
            tick={{ fontSize: 11, fill: "#64748b" }}
            tickLine={false}
            tickFormatter={() => ""}
            axisLine={{ stroke: "#cbd5e1" }}
            interval={tickInterval}
          />
          <YAxis
            stroke="#94a3b8"
            tick={{ fontSize: 11, fill: "#64748b" }}
            domain={priceDomain}
            tickFormatter={v => v.toFixed(2)}
            width={56}
            tickLine={false}
          />
          <Tooltip content={<ChartTooltip />} />
          <Bar dataKey="highLow" shape={<CandlestickShape />} isAnimationActive={false} />
          {hasTrades && (
            <Bar dataKey="buyY" shape={<BuyMarkerShape />} isAnimationActive={false} />
          )}
          {hasTrades && (
            <Bar dataKey="sellY" shape={<SellMarkerShape />} isAnimationActive={false} />
          )}
          {maDefs.map(({ type, period }, idx) => (
            <Line
              key={`${type}-${period}`}
              dataKey={`${type} ${period}`}
              stroke={maColor(idx)}
              dot={false}
              strokeWidth={1.5}
              isAnimationActive={false}
              connectNulls={false}
            />
          ))}
        </ComposedChart>
      </ResponsiveContainer>

      {/* Volume bar chart, colored by up/down day, sharing the x-axis */}
      <ResponsiveContainer width="100%" height={volumeHeight}>
        <ComposedChart data={visibleData} margin={{ top: 8, right: 24, bottom: 40, left: 56 }} syncId="price-chart">
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
          <XAxis
            dataKey="date"
            stroke="#94a3b8"
            tick={{ fontSize: 11, fill: "#64748b" }}
            angle={-45}
            textAnchor="end"
            tickLine={false}
            interval={tickInterval}
          />
          <YAxis
            stroke="#94a3b8"
            tick={{ fontSize: 11, fill: "#64748b" }}
            domain={volumeDomain}
            tickFormatter={formatVolume}
            width={56}
            tickLine={false}
          />
          {/* No Tooltip here: the top chart's tooltip is synced via syncId, so a
              second one would duplicate the floating panel on every hover. */}
          <Bar
            dataKey="volume"
            isAnimationActive={false}
            shape={(props) => {
              const { x, y, width, height, payload } = props;
              const color = payload.close >= payload.open ? "#22c55e" : "#ef4444";
              return <rect x={x} y={y} width={width} height={Math.max(height, 0)} fill={color} opacity={0.7} />;
            }}
          />
        </ComposedChart>
      </ResponsiveContainer>

      {/* Position value panel: running shares x close, only when trades are shown.
          Not synced with the top chart (own syncId) so hovering it shows its own
          position tooltip instead of duplicating the price tooltip. */}
      {hasTrades && (
        <React.Fragment>
          <div className="price-chart-panel-label">Position value ({market}:{code})</div>
          <ResponsiveContainer width="100%" height={positionHeight}>
            <ComposedChart data={visibleData} margin={{ top: 8, right: 24, bottom: 0, left: 56 }} syncId="position-chart">
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="date"
                stroke="#94a3b8"
                tick={{ fontSize: 11, fill: "#64748b" }}
                tickLine={false}
                tickFormatter={() => ""}
                axisLine={{ stroke: "#cbd5e1" }}
                interval={tickInterval}
              />
              <YAxis
                stroke="#94a3b8"
                tick={{ fontSize: 11, fill: "#64748b" }}
                domain={positionDomain}
                tickFormatter={formatMoney}
                width={56}
                tickLine={false}
              />
              <Tooltip content={<PositionTooltip />} />
              <ReferenceLine y={0} stroke="#94a3b8" strokeDasharray="3 3" />
              <Line
                dataKey="basis"
                stroke="#94a3b8"
                strokeWidth={1}
                strokeDasharray="4 4"
                dot={false}
                isAnimationActive={false}
                connectNulls
              />
              <Area
                dataKey="positionValueAbove"
                stroke="#16a34a"
                strokeWidth={1.5}
                fill="#16a34a"
                fillOpacity={0.2}
                isAnimationActive={false}
                connectNulls={false}
              />
              <Area
                dataKey="positionValueBelow"
                stroke="#dc2626"
                strokeWidth={1.5}
                fill="#dc2626"
                fillOpacity={0.2}
                isAnimationActive={false}
                connectNulls={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </React.Fragment>
      )}

      {/* Horizontal scrollbar for panning the visible window across the full range.
          The spacer width is proportional to total/windowSize so the thumb shows
          the visible fraction of the data. */}
      {zoomed && (
        <div className="price-chart-scrollbar-row">
          <div className="price-chart-scrollbar" ref={scrollbarRef} onScroll={onScrollbarScroll}>
            <div
              className="price-chart-scrollbar-spacer"
              style={{ width: `${(total / windowSize) * 100}%` }}
            />
          </div>
          <span className="price-chart-scrollbar-label">
            {visibleData[0].date} - {visibleData[visibleData.length - 1].date}
          </span>
        </div>
      )}
    </div>
  );
};

window.PriceChart = PriceChart;
window.PriceChartMovingAverageColors = MA_COLORS;
