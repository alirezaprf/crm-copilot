import { useEffect, useRef } from "react";
import type { TrendRow } from "./api";
import { L } from "./labels";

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
              label: "kg",
              data: rows.map((r) => r.kg ?? null),
              borderColor: "#e6e7e1",
              backgroundColor: "rgba(230,231,225,0.08)",
              fill: true,
              tension: 0.15,
              yAxisID: "y",
              pointRadius: 0,
            },
            {
              label: "revenue",
              data: rows.map((r) => r.revenue ?? null),
              borderColor: "#93a3a3",
              fill: false,
              tension: 0.15,
              yAxisID: "y1",
              pointRadius: 0,
            },
            {
              label: "SOW %",
              data: rows.map((r) => r.sow_pct ?? null),
              borderColor: "#57946a",
              fill: false,
              tension: 0.15,
              yAxisID: "y2",
              pointRadius: 0,
              spanGaps: true,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          plugins: {
            legend: {
              labels: { color: "#93a3a3", boxWidth: 10, font: { size: 11 } },
            },
            tooltip: { mode: "index", intersect: false },
          },
          scales: {
            x: {
              ticks: { color: "#93a3a3", maxRotation: 0, font: { size: 10 } },
              grid: { color: "#243336" },
            },
            y: {
              ticks: { color: "#e6e7e1", font: { size: 10 } },
              grid: { color: "#243336" },
            },
            y1: {
              position: "right",
              ticks: { color: "#93a3a3", font: { size: 10 } },
              grid: { drawOnChartArea: false },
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
    <div style={{ height: 220 }} dir="ltr">
      <canvas ref={canvasRef} />
    </div>
  );
}
