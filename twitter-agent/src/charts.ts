import QuickChart from 'quickchart-js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHART_DIR = path.resolve(__dirname, '../data/charts');

if (!fs.existsSync(CHART_DIR)) fs.mkdirSync(CHART_DIR, { recursive: true });

const DARK_BG = '#0a0a0a';
const ACCENT = '#00ff88';
const TEXT_COLOR = '#e0e0e0';
const COLORS = ['#00ff88', '#00b4d8', '#ff6b6b', '#ffd93d', '#c77dff', '#72efdd', '#ff8fab'];

export async function generateRoutingPieChart(
  data: Record<string, number>,
): Promise<string> {
  const labels = Object.keys(data);
  const values = Object.values(data);

  const chart = new QuickChart();
  chart.setConfig({
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data: values,
        backgroundColor: COLORS.slice(0, labels.length),
        borderWidth: 0,
      }],
    },
    options: {
      plugins: {
        legend: { labels: { color: TEXT_COLOR, font: { size: 14 } } },
        datalabels: { color: TEXT_COLOR, font: { size: 12 }, formatter: (v: number) => `${v.toFixed(1)}%` },
      },
    },
  });
  chart.setWidth(800).setHeight(450).setBackgroundColor(DARK_BG);

  const filePath = path.join(CHART_DIR, `routing-${Date.now()}.png`);
  await chart.toFile(filePath);
  return filePath;
}

export async function generateFlowBarChart(
  chainFlows: Array<{ chain: string; inflow: number; outflow: number }>,
): Promise<string> {
  const chart = new QuickChart();
  chart.setConfig({
    type: 'bar',
    data: {
      labels: chainFlows.map(c => c.chain),
      datasets: [
        {
          label: 'Inflows',
          data: chainFlows.map(c => c.inflow / 1_000_000),
          backgroundColor: ACCENT,
        },
        {
          label: 'Outflows',
          data: chainFlows.map(c => -c.outflow / 1_000_000),
          backgroundColor: '#ff6b6b',
        },
      ],
    },
    options: {
      scales: {
        x: { ticks: { color: TEXT_COLOR }, grid: { display: false } },
        y: {
          ticks: { color: TEXT_COLOR, callback: (v: number) => `$${v}M` },
          grid: { color: '#222' },
        },
      },
      plugins: {
        legend: { labels: { color: TEXT_COLOR } },
      },
    },
  });
  chart.setWidth(800).setHeight(450).setBackgroundColor(DARK_BG);

  const filePath = path.join(CHART_DIR, `flows-${Date.now()}.png`);
  await chart.toFile(filePath);
  return filePath;
}

export async function generateTrendLineChart(
  dataPoints: Array<{ label: string; protocolRouted: number; manual: number }>,
): Promise<string> {
  const chart = new QuickChart();
  chart.setConfig({
    type: 'line',
    data: {
      labels: dataPoints.map(d => d.label),
      datasets: [
        {
          label: 'Protocol-routed %',
          data: dataPoints.map(d => d.protocolRouted),
          borderColor: ACCENT,
          backgroundColor: 'transparent',
          tension: 0.3,
          pointRadius: 3,
        },
        {
          label: 'Manual bridge %',
          data: dataPoints.map(d => d.manual),
          borderColor: '#ff6b6b',
          backgroundColor: 'transparent',
          tension: 0.3,
          pointRadius: 3,
        },
      ],
    },
    options: {
      scales: {
        x: { ticks: { color: TEXT_COLOR }, grid: { display: false } },
        y: {
          ticks: { color: TEXT_COLOR, callback: (v: number) => `${v}%` },
          grid: { color: '#222' },
          min: 0,
          max: 100,
        },
      },
      plugins: {
        legend: { labels: { color: TEXT_COLOR } },
      },
    },
  });
  chart.setWidth(800).setHeight(450).setBackgroundColor(DARK_BG);

  const filePath = path.join(CHART_DIR, `ratio-${Date.now()}.png`);
  await chart.toFile(filePath);
  return filePath;
}

// Cleanup old charts
export function cleanupCharts(maxAgeMs: number = 24 * 3600_000) {
  const files = fs.readdirSync(CHART_DIR);
  const cutoff = Date.now() - maxAgeMs;
  for (const f of files) {
    const fp = path.join(CHART_DIR, f);
    const stat = fs.statSync(fp);
    if (stat.mtimeMs < cutoff) fs.unlinkSync(fp);
  }
}
