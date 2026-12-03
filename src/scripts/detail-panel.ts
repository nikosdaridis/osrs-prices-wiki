import { disposeChart, renderChart, type ChartStats } from "./chart";
import { initMetricsReorder } from "./detail-metrics-order";
import {
  colorVarFor,
  formatInt,
  formatPercent,
  formatShort,
  formatSigned,
  formatTimeAgoFromUnix,
  FREE_TO_PLAY_ICON,
  iconUrl,
  MEMBER_ICON,
  tradeTimeColorVar,
} from "./format";
import { BOND_CONVERSION_FEE_PERCENT } from "./tax";
import { isTimestep, type Item, type Timestep } from "./types";
import { isWatched, toggleWatch } from "./watchlist";

const GOOD_VOLUME_THRESHOLD = 5_000;
const EMPTY_CHART_STATS: Readonly<ChartStats> = {
  current: null,
  high: null,
  low: null,
  average: null,
  changePercent: null,
};

let itemByIdMap: Map<number, Item> = new Map();
let currentItem: Item | null = null;
let currentTimestep: Timestep = "5m";
const elementCacheMap = new Map<string, HTMLElement>();

function getCachedElementById(id: string): HTMLElement | null {
  const cached = elementCacheMap.get(id);
  if (cached !== undefined) {
    return cached;
  }
  const element = document.getElementById(id);
  if (element !== null) {
    elementCacheMap.set(id, element);
  }
  return element;
}

export function setItems(items: Item[]): void {
  itemByIdMap = new Map(items.map((item) => [item.id, item]));
  if (currentItem !== null) {
    const updated = itemByIdMap.get(currentItem.id);
    if (updated !== undefined) {
      currentItem = updated;
      renderHeader(updated);
      renderMetrics(updated);
      void loadChart(updated.id, currentTimestep, true);
    }
  }
}

export function init(): void {
  const panel = document.getElementById("detail-panel");
  if (panel === null) {
    return;
  }

  window.addEventListener("detail:open", (event) => {
    const { itemId } = event.detail;
    const isOpen = !panel.classList.contains("hidden");
    if (isOpen && currentItem !== null && currentItem.id === itemId) {
      closePanel();
      return;
    }
    openPanel(itemId);
  });

  document
    .getElementById("detail-close")
    ?.addEventListener("click", closePanel);

  const timestepPills =
    panel.querySelectorAll<HTMLButtonElement>(".timestep-pill");
  timestepPills.forEach((button) => {
    button.addEventListener("click", () => {
      if (!isTimestep(button.dataset.timestep)) {
        return;
      }
      const timestep = button.dataset.timestep;
      currentTimestep = timestep;
      timestepPills.forEach((pill) => {
        pill.setAttribute("aria-selected", String(pill === button));
      });
      if (currentItem !== null) {
        void loadChart(currentItem.id, timestep);
      }
    });
  });

  document.getElementById("detail-star")?.addEventListener("click", () => {
    if (currentItem === null) {
      return;
    }
    toggleWatch(currentItem.id);
    renderStar(currentItem);
  });

  initMetricsReorder();
}

function openPanel(itemId: number): void {
  const item = itemByIdMap.get(itemId);
  if (item === undefined) {
    return;
  }
  currentItem = item;
  getCachedElementById("detail-panel")?.classList.remove("hidden");
  renderHeader(item);
  renderMetrics(item);
  void loadChart(item.id, currentTimestep);
}

function closePanel(): void {
  currentItem = null;
  getCachedElementById("detail-panel")?.classList.add("hidden");
  disposeChart();
}

function renderHeader(item: Item): void {
  setText("detail-name", item.name);
  setText("detail-id", `#${item.id}`);
  setText("detail-examine", item.examine);
  const memberElement = getCachedElementById("detail-members");
  if (memberElement instanceof HTMLImageElement) {
    const membershipLabel = item.members ? "Members" : "Free-to-play";
    memberElement.src = iconUrl(item.members ? MEMBER_ICON : FREE_TO_PLAY_ICON);
    memberElement.alt = membershipLabel;
    memberElement.title = membershipLabel;
  }

  const iconElement = getCachedElementById("detail-icon");
  if (iconElement instanceof HTMLImageElement) {
    iconElement.style.opacity = "1";
    iconElement.src = item.iconUrl;
    iconElement.alt = item.name;
  }

  renderStar(item);

  const wikiLink = getCachedElementById("detail-wiki");
  if (wikiLink instanceof HTMLAnchorElement) {
    wikiLink.href = `https://oldschool.runescape.wiki/w/${encodeURIComponent(item.name.replace(/ /g, "_"))}`;
  }
}

function renderStar(item: Item): void {
  const starElement = getCachedElementById("detail-star");
  if (starElement === null) {
    return;
  }
  const watched = isWatched(item.id);
  starElement.setAttribute("aria-pressed", String(watched));
  starElement.style.color = watched
    ? "var(--color-warn)"
    : "var(--color-muted)";
  const svg = starElement.querySelector("svg");
  if (svg !== null) {
    svg.setAttribute("fill", watched ? "currentColor" : "none");
  }
}

function renderMetrics(item: Item): void {
  setMetric("m-buy", formatInt(item.buy), colorVarFor(item.buy, "buy"));
  setMetric("m-sell", formatInt(item.sell), colorVarFor(item.sell, "sell"));
  setMetric("m-avgbuy", formatShort(item.high24h), "var(--color-fg)");
  setMetric("m-avgsell", formatShort(item.low24h), "var(--color-fg)");
  setMetric(
    "m-margin",
    formatShort(item.margin),
    colorVarFor(item.margin, "margin"),
  );
  const taxPercent =
    item.buy !== null && item.buy > 0 ? (item.tax / item.buy) * 100 : 0;
  const taxDisplay =
    item.tax > 0
      ? `-${formatShort(item.tax)} (${taxPercent.toFixed(2)}%)`
      : formatShort(item.tax);
  setMetric("m-tax", taxDisplay, colorVarFor(item.tax, "tax"));
  setConversionFeeNote(item.conversionFee);
  setMetric("m-roi", formatPercent(item.roi), colorVarFor(item.roi, "roi"));
  setMetric(
    "m-potential",
    formatSigned(item.marginXLimit),
    colorVarFor(item.marginXLimit, "profit"),
  );
  setMetric(
    "m-change",
    formatPercent(item.change24h),
    colorVarFor(item.change24h, "change"),
  );
  setMetric(
    "m-volume",
    item.volume.toLocaleString("en-US"),
    item.volume >= GOOD_VOLUME_THRESHOLD
      ? "var(--color-accent)"
      : "var(--color-fg)",
  );
  setMetric(
    "m-limit",
    item.limit > 0 ? item.limit.toLocaleString("en-US") : "—",
    "var(--color-fg)",
  );
  setMetric(
    "m-last-buy",
    formatTimeAgoFromUnix(item.buyTime),
    tradeTimeColorVar(item.buyTime),
  );
  setMetric(
    "m-last-sell",
    formatTimeAgoFromUnix(item.sellTime),
    tradeTimeColorVar(item.sellTime),
  );
  setMetric(
    "m-margin-vol",
    formatSigned(item.marginXVolume),
    colorVarFor(item.marginXVolume, "profit"),
  );
  setMetric(
    "m-highalch",
    item.highalch > 0 ? formatShort(item.highalch) : "—",
    "var(--color-fg)",
  );
  setMetric(
    "m-lowalch",
    item.lowalch > 0 ? formatShort(item.lowalch) : "—",
    "var(--color-fg)",
  );
}

function renderChartStats(stats: ChartStats): void {
  setMetric(
    "chart-change",
    formatPercent(stats.changePercent),
    colorVarFor(stats.changePercent, "change"),
  );
  setMetric("chart-high", formatShort(stats.high), "var(--color-fg)");
  setMetric("chart-low", formatShort(stats.low), "var(--color-fg)");
  setMetric("chart-avg", formatShort(stats.average), "var(--color-fg)");
}

async function loadChart(
  itemId: number,
  timestep: Timestep,
  silent = false,
): Promise<void> {
  const container = getCachedElementById("chart");
  if (container === null) {
    return;
  }
  if (!silent) {
    renderChartStats(EMPTY_CHART_STATS);
  }
  try {
    const stats = await renderChart(container, itemId, timestep, { silent });
    if (stats !== null) {
      renderChartStats(stats);
    }
  } catch (error) {
    console.error("chart load failed", error);
  }
}

function setText(id: string, value: string): void {
  const element = getCachedElementById(id);
  if (element !== null) {
    element.textContent = value;
  }
}

function setMetric(id: string, value: string, color: string): void {
  const element = getCachedElementById(id);
  if (element === null) {
    return;
  }
  element.textContent = value;
  element.style.color = color;
}

function setConversionFeeNote(conversionFee: number): void {
  const note = getCachedElementById("m-tax-note");
  if (note === null) {
    return;
  }
  note.textContent = `${BOND_CONVERSION_FEE_PERCENT}% convert fee in margin`;
  note.hidden = conversionFee === 0;
}
