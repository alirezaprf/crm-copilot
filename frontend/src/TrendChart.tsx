import { useEffect, useRef } from "react";
import type { TrendRow } from "./api";
import { L } from "./labels";

const COLORS = {
  kg:      "#00c4ad",
  revenue: "#e9a836",
  sow:     "#4caf7d",
  grid:    "#1b2c30",
  tick:    "#6e9490",
  tickBright: "#dde8e6",
};

export function TrendChart({ rows }: { rows: TrendRow[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || rows.length === 0) return;
    let chart: { destroy: () => void } | undefined;
    let cancelled = false;
    void import("chart.js").then((mod) => {
      if (cancelled || !canvasRef.current) return;
      const {
        Chart,
        LineController,
        LineElement,
        PointElement,
        LinearScale,
        CategoryScale,
        Filler,
        Legend,
        Tooltip,
      } = mod;
      Chart.register(
        LineController,
        LineElement,
        PointElement,
        LinearScale,
        CategoryScale,
        Filler,
        Legend,
        Tooltip,
      );
      const node = canvasRef.current;
      if (cancelled || !node) return;
      Chart.getChart(node)?.destroy();
      const labels = rows.map((r) => r.month_key);
      chart = new Chart(node, {
        type: "line",
        data: {
          labels,
          datasets: [
            {
              label: "کیلوگرم",
              data: rows.map((r) => r.kg ?? null),
              borderColor: COLORS.kg,
              backgroundColor: "rgba(0, 196, 173, 0.07)",
              fill: true,
              tension: 0.3,
              yAxisID: "y",
              pointRadius: 0,
              pointHoverRadius: 4,
              borderWidth: 2,
            },
            {
              label: "درآمد",
              data: rows.map((r) => r.revenue ?? null),
              borderColor: COLORS.revenue,
              backgroundColor: "transparent",
              fill: false,
              tension: 0.3,
              yAxisID: "y1",
              pointRadius: 0,
              pointHoverRadius: 4,
              borderWidth: 1.5,
              borderDash: [4, 3],
            },
            {
              label: "SOW %",
              data: rows.map((r) => r.sow_pct ?? null),
              borderColor: COLORS.sow,
              backgroundColor: "transparent",
              fill: false,
              tension: 0.3,
              yAxisID: "y2",
              pointRadius: 0,
              pointHoverRadius: 4,
              borderWidth: 1.5,
              spanGaps: true,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          interaction: {
            mode: "index",
            intersect: false,
          },
          plugins: {
            legend: {
              position: "bottom",
              labels: {
                color: COLORS.tick,
                boxWidth: 12,
                boxHeight: 2,
                padding: 16,
                font: { size: 11, family: "Vazirmatn Variable, sans-serif" },
                usePointStyle: false,
              },
            },
            tooltip: {
              backgroundColor: "#111c1f",
              borderColor: "#1e3035",
              borderWidth: 1,
              titleColor: "#dde8e6",
              bodyColor: "#6e9490",
              padding: 10,
              titleFont: { size: 11 },
              bodyFont: { size: 11 },
            },
          },
          scales: {
            x: {
              ticks: {
                color: COLORS.tick,
                maxRotation: 0,
                font: { size: 10 },
                maxTicksLimit: 12,
              },
              grid: { color: COLORS.grid },
              border: { color: COLORS.grid },
            },
            y: {
              ticks: {
                color: COLORS.tickBright,
                font: { size: 10 },
                maxTicksLimit: 6,
              },
              grid: { color: COLORS.grid },
              border: { color: COLORS.grid },
            },
            y1: {
              position: "right",
              ticks: {
                color: COLORS.revenue,
                font: { size: 10 },
                maxTicksLimit: 6,
              },
              grid: { drawOnChartArea: false },
              border: { color: COLORS.grid },
            },
            y2: {
              display: false,
            },
          },
        },
      });
    });
    return () => {
      cancelled = true;
      chart?.destroy();
    };
  }, [rows]);

  if (rows.length === 0) {
    return <p className="empty">{L.emptyTrend}</p>;
  }
  return (
    <div style={{ height: 240 }} dir="ltr">
      <canvas ref={canvasRef} aria-label={L.trendTitle} role="img" />
    </div>
  );
}
