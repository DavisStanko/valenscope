// Valenscope: model your net worth over time. Tracks assets, debts, income, and expenses.
// Copyright (C) 2026 Davis Stanko (https://davisstanko.com)
// License: GPL-3.0-only (see LICENSE.md).
// @ts-nocheck
"use client";

import Chart from "chart.js/auto";
import annotationPlugin from "chartjs-plugin-annotation";
import {
  formatCurrency,
  formatCurrencyShort,
  pickEmoji,
} from "@/lib/core/utils";
import { calculateProjectionOverTime } from "@/lib/core/simulation";

Chart.register(annotationPlugin);

let projectionChart = null;
let activeTimeRangeMonths = 360;
let lastBuiltAnnotations = {};
let lastMilestoneItems = [];
let lastTotalLabels = 0;

const LABEL_ROW_HEIGHT = 28;
const LABEL_HORIZONTAL_GAP = 8;

export function destroyChart() {
  if (projectionChart) {
    projectionChart.destroy();
    projectionChart = null;
  }
  lastBuiltAnnotations = {};
  lastMilestoneItems = [];
  lastTotalLabels = 0;
}

function areMilestonesVisible() {
  const toggle = document.getElementById("show-milestones-toggle");
  return toggle ? !!toggle.checked : true;
}

function measureLabelWidth(ctx, text) {
  try {
    const context2d = ctx && ctx.getContext ? ctx.getContext("2d") : null;
    if (context2d) {
      context2d.save();
      context2d.font = "bold 11px sans-serif";
      const width = context2d.measureText(String(text)).width;
      context2d.restore();
      return Math.ceil(width) + 12;
    }
  } catch (err) {}
  return String(text).length * 7 + 12;
}

function assignStaggeredYAdjusts(items, annotations, totalLabels, canvasEl, chartArea, xScale) {
  if (!items || items.length === 0) return false;

  const hasValidArea = chartArea && chartArea.right > chartArea.left;
  const leftEdge = hasValidArea ? chartArea.left : 60;
  const rightEdge = hasValidArea
    ? chartArea.right
    : Math.max(360, (canvasEl?.clientWidth || 900) - 20);
  const plotWidth = Math.max(100, rightEdge - leftEdge);

  const sorted = [...items].sort((a, b) => a.labelIndex - b.labelIndex || a.order - b.order);
  const rows = [];
  let changed = false;

  for (const item of sorted) {
    const boxWidth = measureLabelWidth(canvasEl, item.content);
    const halfWidth = boxWidth / 2;

    let rawX;
    if (xScale && typeof xScale.getPixelForValue === "function") {
      rawX = xScale.getPixelForValue(item.labelIndex);
    } else {
      rawX =
        totalLabels > 1
          ? leftEdge + (item.labelIndex / (totalLabels - 1)) * plotWidth
          : leftEdge + plotWidth / 2;
    }

    const minCenter = leftEdge + halfWidth + 4;
    const maxCenter = rightEdge - halfWidth - 4;
    const centerX =
      minCenter <= maxCenter
        ? Math.max(minCenter, Math.min(maxCenter, rawX))
        : (leftEdge + rightEdge) / 2;

    const x1 = centerX - halfWidth;
    const x2 = centerX + halfWidth;

    let chosenRow = 0;
    while (chosenRow < rows.length) {
      const overlaps = rows[chosenRow].some(
        ([a, b]) => !(x2 + LABEL_HORIZONTAL_GAP < a || x1 - LABEL_HORIZONTAL_GAP > b)
      );
      if (!overlaps) break;
      chosenRow++;
    }

    if (!rows[chosenRow]) rows[chosenRow] = [];
    rows[chosenRow].push([x1, x2]);

    const nextYAdjust = -(chosenRow * LABEL_ROW_HEIGHT);
    const ann = annotations[item.key];
    if (ann && ann.label && ann.label.yAdjust !== nextYAdjust) {
      ann.label.yAdjust = nextYAdjust;
      changed = true;
    }
  }

  return changed;
}

function adjustPointVisibility(chart) {
  try {
    if (!chart || !chart.scales || !chart.data) return;

    const xScale = chart.scales.x;
    if (!xScale || !xScale.ticks) return;

    const labels = chart.data.labels.map((l) => String(l));
    const radiusArray = labels.map(() => 0);

    const normalized = (s) =>
      String(s)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "");
    const normLabels = labels.map((l) => normalized(l));

    const discovered = new Set();

    xScale.ticks.forEach((t) => {
      if (typeof t.value === "number" && Number.isFinite(t.value)) {
        const idx = Math.round(t.value);
        if (idx >= 0 && idx < labels.length) discovered.add(idx);
        return;
      }

      if (typeof t.index === "number" && Number.isFinite(t.index)) {
        const idx = Math.round(t.index);
        if (idx >= 0 && idx < labels.length) discovered.add(idx);
        return;
      }

      const tl = t.label != null ? String(t.label) : String(t.value);
      const nt = normalized(tl);
      for (let i = 0; i < normLabels.length; i++) {
        if (nt && (normLabels[i].includes(nt) || nt.includes(normLabels[i]))) {
          discovered.add(i);
          break;
        }
      }
    });

    if (discovered.size === 0) {
      try {
        xScale.ticks.forEach((t) => {
          const tickPixel = t && (t.x || t.pos || t.px || t.pixel || null);
          if (tickPixel == null) return;

          let bestIdx = -1;
          let bestDist = Infinity;
          for (let i = 0; i < labels.length; i++) {
            let px;
            try {
              px = xScale.getPixelForValue(undefined, i);
            } catch (e) {
              try {
                px = xScale.getPixelForTick ? xScale.getPixelForTick(i) : null;
              } catch (err) {
                px = null;
              }
            }
            if (px == null) continue;
            const d = Math.abs(px - tickPixel);
            if (d < bestDist) {
              bestDist = d;
              bestIdx = i;
            }
          }
          if (bestIdx >= 0) discovered.add(bestIdx);
        });
      } catch (err) {}
    }

    if (discovered.size === 0) {
      const step = Math.max(1, Math.round(labels.length / 12));
      for (let i = 0; i < labels.length; i += step) discovered.add(i);
    }

    discovered.forEach((i) => {
      if (i >= 0 && i < radiusArray.length) radiusArray[i] = 4;
    });

    if (chart.data.datasets && chart.data.datasets[0]) {
      chart.data.datasets[0].pointRadius = radiusArray;
      chart.update("none");
    }
  } catch (err) {
    console.error("adjustPointVisibility error:", err);
  }
}

export function applyMilestonesVisibility() {
  if (!projectionChart) return;

  const visible = areMilestonesVisible();
  if (visible && lastMilestoneItems.length > 0) {
    assignStaggeredYAdjusts(
      lastMilestoneItems,
      lastBuiltAnnotations,
      lastTotalLabels,
      projectionChart.canvas,
      projectionChart.chartArea,
      projectionChart.scales?.x
    );
  }

  projectionChart.options.plugins.annotation.annotations = visible
    ? lastBuiltAnnotations
    : {};
  projectionChart.update();
}

export function updateChart(currentData, currentTimeRangeMonths) {
  activeTimeRangeMonths = currentTimeRangeMonths;

  const {
    labels,
    netWorthData,
    debtPayoffAnnotations,
    retirementAnnotation,
    netZeroAnnotation,
    financialIndependenceAnnotation,
    wealthMilestoneAnnotations,
  } = calculateProjectionOverTime(currentData, currentTimeRangeMonths);

  const ctx = document.getElementById("projectionChart");
  if (!ctx) return;

  if (!labels || labels.length === 0 || !netWorthData || netWorthData.length === 0) {
    return;
  }

  const isSmallScreen = window.innerWidth <= 480;
  const annotations = {};
  const milestoneItems = [];
  let order = 0;

  debtPayoffAnnotations.forEach((event, index) => {
    const content = isSmallScreen ? String(index + 1) : `${event.name} paid off`;
    const key = `debtPayoff${index}`;

    milestoneItems.push({
      key,
      labelIndex: event.labelIndex,
      content,
      order: order++,
    });

    annotations[key] = {
      type: "line",
      xMin: event.labelIndex,
      xMax: event.labelIndex,
      borderColor: "rgba(239, 68, 68, 0.7)",
      borderWidth: 2,
      borderDash: [5, 5],
      label: {
        display: true,
        content,
        position: "start",
        yAdjust: 0,
        backgroundColor: "rgba(239, 68, 68, 0.85)",
        color: "#fff",
        font: {
          size: 11,
          weight: "bold",
        },
        padding: 4,
        borderRadius: 4,
      },
    };
  });

  if (retirementAnnotation) {
    const retirementLabel = isSmallScreen
      ? pickEmoji("🏖️ Retirement", "🏖️")
      : "🏖️ Retirement";
    const key = "retirement";

    milestoneItems.push({
      key,
      labelIndex: retirementAnnotation.labelIndex,
      content: retirementLabel,
      order: order++,
    });

    annotations[key] = {
      type: "line",
      xMin: retirementAnnotation.labelIndex,
      xMax: retirementAnnotation.labelIndex,
      borderColor: "rgba(168, 85, 247, 0.7)",
      borderWidth: 2,
      borderDash: [5, 5],
      label: {
        display: true,
        content: retirementLabel,
        position: "start",
        yAdjust: 0,
        backgroundColor: "rgba(168, 85, 247, 0.85)",
        color: "#fff",
        font: {
          size: 11,
          weight: "bold",
        },
        padding: 4,
        borderRadius: 4,
      },
    };
  }

  if (netZeroAnnotation) {
    const netZeroLabel = isSmallScreen
      ? pickEmoji("🎯 Net Zero", "🎯")
      : "🎯 Net Zero";
    const key = "netZero";

    milestoneItems.push({
      key,
      labelIndex: netZeroAnnotation.labelIndex,
      content: netZeroLabel,
      order: order++,
    });

    annotations[key] = {
      type: "line",
      xMin: netZeroAnnotation.labelIndex,
      xMax: netZeroAnnotation.labelIndex,
      borderColor: "rgba(34, 197, 94, 0.8)",
      borderWidth: 2,
      borderDash: [5, 5],
      label: {
        display: true,
        content: netZeroLabel,
        position: "start",
        yAdjust: 0,
        backgroundColor: "rgba(34, 197, 94, 0.9)",
        color: "#fff",
        font: {
          size: 11,
          weight: "bold",
        },
        padding: 4,
        borderRadius: 4,
      },
    };
  }

  if (financialIndependenceAnnotation) {
    const fiLabel = isSmallScreen
      ? pickEmoji("🌟 FI Achieved", "🌟")
      : "🌟 FI Achieved";
    const key = "financialIndependence";

    milestoneItems.push({
      key,
      labelIndex: financialIndependenceAnnotation.labelIndex,
      content: fiLabel,
      order: order++,
    });

    annotations[key] = {
      type: "line",
      xMin: financialIndependenceAnnotation.labelIndex,
      xMax: financialIndependenceAnnotation.labelIndex,
      borderColor: "rgba(251, 191, 36, 0.9)",
      borderWidth: 2,
      borderDash: [5, 5],
      label: {
        display: true,
        content: fiLabel,
        position: "start",
        yAdjust: 0,
        backgroundColor: "rgba(251, 191, 36, 0.95)",
        color: "#000",
        font: {
          size: 11,
          weight: "bold",
        },
        padding: 4,
        borderRadius: 4,
      },
    };
  }

  wealthMilestoneAnnotations.forEach((milestone, index) => {
    const milestoneLabel = isSmallScreen
      ? pickEmoji(milestone.label, "💰")
      : milestone.label;
    const key = `wealthMilestone${index}`;

    milestoneItems.push({
      key,
      labelIndex: milestone.labelIndex,
      content: milestoneLabel,
      order: order++,
    });

    annotations[key] = {
      type: "line",
      xMin: milestone.labelIndex,
      xMax: milestone.labelIndex,
      borderColor: milestone.color,
      borderWidth: 2,
      borderDash: [5, 5],
      label: {
        display: true,
        content: milestoneLabel,
        position: "start",
        yAdjust: 0,
        backgroundColor: milestone.color,
        color: "#fff",
        font: {
          size: 11,
          weight: "bold",
        },
        padding: 4,
        borderRadius: 4,
      },
    };
  });

  lastBuiltAnnotations = annotations;
  lastMilestoneItems = milestoneItems;
  lastTotalLabels = labels.length;

  assignStaggeredYAdjusts(
    milestoneItems,
    annotations,
    labels.length,
    ctx,
    projectionChart?.chartArea,
    null
  );

  const visible = areMilestonesVisible();
  const activeAnnotations = visible ? annotations : {};

  if (projectionChart && !projectionChart.canvas.isConnected) {
    projectionChart.destroy();
    projectionChart = null;
  }

  if (projectionChart) {
    projectionChart.data.labels = labels;
    projectionChart.data.datasets[0].data = netWorthData;
    projectionChart.data.datasets[0].pointBackgroundColor = function (pointCtx) {
      const y = pointCtx.parsed && pointCtx.parsed.y;
      return typeof y === "number" && y < 0
        ? "rgb(239, 68, 68)"
        : "rgb(34, 197, 94)";
    };
    projectionChart.data.datasets[0].pointBorderColor =
      projectionChart.data.datasets[0].pointBackgroundColor;
    projectionChart.options.scales.x.ticks.maxRotation = 0;
    projectionChart.options.scales.x.ticks.minRotation = 0;
    projectionChart.options.plugins.annotation.annotations = activeAnnotations;
    projectionChart.update();

    if (
      visible &&
      assignStaggeredYAdjusts(
        lastMilestoneItems,
        lastBuiltAnnotations,
        lastTotalLabels,
        projectionChart.canvas,
        projectionChart.chartArea,
        projectionChart.scales?.x
      )
    ) {
      projectionChart.update("none");
    }

    adjustPointVisibility(projectionChart);
  } else {
    projectionChart = new Chart(ctx, {
      type: "line",
      data: {
        labels: labels,
        datasets: [
          {
            label: "Net Worth",
            data: netWorthData,
            borderColor: "rgb(34, 197, 94)",
            backgroundColor: "rgba(34, 197, 94, 0.1)",
            pointBackgroundColor: function (pointCtx) {
              const y = pointCtx.parsed && pointCtx.parsed.y;
              return typeof y === "number" && y < 0
                ? "rgb(239, 68, 68)"
                : "rgb(34, 197, 94)";
            },
            pointBorderColor: function (pointCtx) {
              const y = pointCtx.parsed && pointCtx.parsed.y;
              return typeof y === "number" && y < 0
                ? "rgb(239, 68, 68)"
                : "rgb(34, 197, 94)";
            },
            pointRadius: 4,
            pointHoverRadius: 6,
            tension: 0.1,
            fill: true,
            segment: {
              backgroundColor: (segCtx) =>
                segCtx.p0.parsed.y < 0 && segCtx.p1.parsed.y < 0
                  ? "rgba(239, 68, 68, 0.1)"
                  : undefined,
              borderColor: (segCtx) =>
                segCtx.p0.parsed.y < 0 && segCtx.p1.parsed.y < 0
                  ? "rgb(239, 68, 68)"
                  : undefined,
            },
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        onResize: (chart) => {
          if (
            areMilestonesVisible() &&
            lastMilestoneItems.length > 0 &&
            assignStaggeredYAdjusts(
              lastMilestoneItems,
              lastBuiltAnnotations,
              lastTotalLabels,
              chart.canvas,
              chart.chartArea,
              chart.scales?.x
            )
          ) {
            chart.update("none");
          }
        },
        plugins: {
          annotation: {
            annotations: activeAnnotations,
          },
          legend: {
            display: false,
          },
          tooltip: {
            mode: "index",
            intersect: false,
            callbacks: {
              label: function (context) {
                return (
                  context.dataset.label +
                  ": " +
                  formatCurrency(context.parsed.y)
                );
              },
            },
          },
        },
        scales: {
          y: {
            beginAtZero: false,
            ticks: {
              callback: function (value) {
                return formatCurrencyShort(value);
              },
              color: "#6b7280",
            },
            grid: {
              color: "rgba(0, 0, 0, 0.05)",
            },
          },
          x: {
            grid: {
              display: false,
            },
            afterBuildTicks: function (axis) {
              const months = activeTimeRangeMonths;
              let step = 1;
              if (months > 120) step = 6;
              else if (months > 60) step = 3;
              else if (months > 24) step = 2;

              if (months > 60) {
                axis.ticks = axis.ticks.filter(
                  (tick) => (tick.value * step) % 12 === 0
                );
              } else if (months > 12) {
                axis.ticks = axis.ticks.filter(
                  (tick) => (tick.value * step) % 6 === 0
                );
              }
            },
            ticks: {
              autoSkip: true,
              autoSkipPadding: 16,
              maxRotation: 0,
              minRotation: 0,
              color: "#6b7280",
              callback: function (value) {
                const label = this.getLabelForValue(value);
                if (activeTimeRangeMonths >= 240 && typeof label === "string") {
                  const yearMatch = label.match(/\d{4}$/);
                  if (yearMatch) return yearMatch[0];
                }
                return label;
              },
            },
          },
        },
        interaction: {
          mode: "nearest",
          axis: "x",
          intersect: false,
        },
      },
    });

    if (
      visible &&
      assignStaggeredYAdjusts(
        lastMilestoneItems,
        lastBuiltAnnotations,
        lastTotalLabels,
        projectionChart.canvas,
        projectionChart.chartArea,
        projectionChart.scales?.x
      )
    ) {
      projectionChart.update("none");
    }

    adjustPointVisibility(projectionChart);
  }
}

export function getProjectionChart() {
  return projectionChart;
}
