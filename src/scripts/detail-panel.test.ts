import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockedFunction,
} from "vitest";
import type { ChartStats } from "./chart";
import { dispatchAppEvent } from "./events";
import { formatPercent, formatShort } from "./format";
import type { Item, Timestep } from "./types";

vi.mock("./chart", () => ({ renderChart: vi.fn(), disposeChart: vi.fn() }));
vi.mock("./detail-metrics-order", () => ({ initMetricsReorder: vi.fn() }));
vi.mock("./watchlist", () => ({
  isWatched: vi.fn(() => false),
  toggleWatch: vi.fn(),
}));

const EMPTY_METRIC_TEXT = "—";
const STAT_TILE_IDS = [
  "chart-change",
  "chart-low",
  "chart-avg",
  "chart-high",
] as const;
const CLEARED_TILES = STAT_TILE_IDS.map(() => EMPTY_METRIC_TEXT);
const TIMESTEPS: Timestep[] = ["5m", "1h"];

const WHIP_STATS: ChartStats = {
  current: 100_500,
  high: 101_000,
  low: 99_500,
  average: 100_300,
  changePercent: -1.49,
};
const WHIP_ONE_HOUR_STATS: ChartStats = { ...WHIP_STATS, high: 202_000 };
const WHIP_REFRESHED_STATS: ChartStats = { ...WHIP_STATS, high: 102_000 };
const GODSWORD_STATS: ChartStats = {
  current: 150_000,
  high: 151_000,
  low: 149_000,
  average: 150_100,
  changePercent: 0.67,
};

interface FakeElement {
  textContent: string;
  hidden: boolean;
  dataset: Record<string, string>;
  style: Record<string, string>;
  classList: {
    add: (name: string) => void;
    remove: (name: string) => void;
    contains: (name: string) => boolean;
  };
  setAttribute: (name: string, value: string) => void;
  querySelector: (selector: string) => null;
  querySelectorAll: (selector: string) => FakeElement[];
  addEventListener: (type: string, listener: () => void) => void;
  click: () => void;
}

interface FakePage {
  element: (id: string) => FakeElement;
  timestepPill: (timestep: Timestep) => FakeElement;
}

type RenderChartMock = MockedFunction<
  (typeof import("./chart"))["renderChart"]
>;

let renderChartMock: RenderChartMock;
let detailPanel: typeof import("./detail-panel");
let page: FakePage;

function createItem(id: number, name: string): Item {
  return {
    id,
    name,
    slug: name.toLowerCase().replaceAll(" ", "-"),
    icon: `${name}.png`,
    iconUrl: "",
    examine: "",
    members: true,
    limit: 70,
    highalch: 72_000,
    lowalch: 48_000,
    buy: 1_400_000,
    sell: 1_350_000,
    buyTime: null,
    sellTime: null,
    volume: 110_000,
    tax: 28_000,
    conversionFee: 0,
    margin: 22_000,
    roi: 1.6,
    marginXLimit: 1_540_000,
    marginXVolume: 2_420_000_000,
    high24h: 1_390_000,
    low24h: 1_340_000,
    change24h: 0.7,
  };
}

const WHIP = createItem(4151, "Abyssal whip");
const GODSWORD = createItem(11802, "Armadyl godsword");

function createFakeElement(
  dataset: Record<string, string> = {},
  children: FakeElement[] = [],
): FakeElement {
  const classNames = new Set<string>();
  const clickListeners: (() => void)[] = [];
  return {
    textContent: "",
    hidden: false,
    dataset,
    style: {},
    classList: {
      add: (name) => {
        classNames.add(name);
      },
      remove: (name) => {
        classNames.delete(name);
      },
      contains: (name) => classNames.has(name),
    },
    setAttribute: () => {},
    querySelector: () => null,
    querySelectorAll: () => children,
    addEventListener: (type, listener) => {
      if (type === "click") {
        clickListeners.push(listener);
      }
    },
    click: () => {
      for (const listener of clickListeners) {
        listener();
      }
    },
  };
}

function stubPage(): FakePage {
  const pillMap = new Map(
    TIMESTEPS.map((timestep) => [timestep, createFakeElement({ timestep })]),
  );
  const panel = createFakeElement({}, [...pillMap.values()]);
  panel.classList.add("hidden");
  const elementMap = new Map<string, FakeElement>([["detail-panel", panel]]);
  const element = (id: string): FakeElement => {
    const existing = elementMap.get(id);
    if (existing !== undefined) {
      return existing;
    }
    const created = createFakeElement();
    elementMap.set(id, created);
    return created;
  };
  vi.stubGlobal("document", { getElementById: element });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("HTMLImageElement", class {});
  vi.stubGlobal("HTMLAnchorElement", class {});
  return {
    element,
    timestepPill: (timestep) => {
      const pill = pillMap.get(timestep);
      if (pill === undefined) {
        throw new Error(`No ${timestep} pill`);
      }
      return pill;
    },
  };
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function holdNextChart(): (stats: ChartStats) => Promise<void> {
  let release: (stats: ChartStats) => void = () => {};
  renderChartMock.mockImplementationOnce(
    () =>
      new Promise<ChartStats | null>((resolve) => {
        release = resolve;
      }),
  );
  return async (stats) => {
    release(stats);
    await settle();
  };
}

function readTiles(): string[] {
  return STAT_TILE_IDS.map((id) => page.element(id).textContent);
}

function tilesFor(stats: ChartStats): string[] {
  return [
    formatPercent(stats.changePercent),
    formatShort(stats.low),
    formatShort(stats.average),
    formatShort(stats.high),
  ];
}

async function openWithChart(item: Item, stats: ChartStats): Promise<void> {
  const releaseChart = holdNextChart();
  dispatchAppEvent("detail:open", { itemId: item.id });
  await releaseChart(stats);
}

describe("detail panel chart stats", () => {
  beforeEach(async () => {
    vi.resetModules();
    page = stubPage();
    renderChartMock = vi.mocked((await import("./chart")).renderChart);
    detailPanel = await import("./detail-panel");
    detailPanel.init();
    detailPanel.setItems([WHIP, GODSWORD]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("clears the stats while another item's chart loads", async () => {
    await openWithChart(WHIP, WHIP_STATS);
    expect(readTiles()).toEqual(tilesFor(WHIP_STATS));

    const releaseGodsword = holdNextChart();
    dispatchAppEvent("detail:open", { itemId: GODSWORD.id });
    expect(readTiles()).toEqual(CLEARED_TILES);

    await releaseGodsword(GODSWORD_STATS);
    expect(readTiles()).toEqual(tilesFor(GODSWORD_STATS));
  });

  it("clears the stats while another timestep loads", async () => {
    await openWithChart(WHIP, WHIP_STATS);

    const releaseOneHour = holdNextChart();
    page.timestepPill("1h").click();
    expect(renderChartMock).toHaveBeenLastCalledWith(
      expect.anything(),
      WHIP.id,
      "1h",
      { silent: false },
    );
    expect(readTiles()).toEqual(CLEARED_TILES);

    await releaseOneHour(WHIP_ONE_HOUR_STATS);
    expect(readTiles()).toEqual(tilesFor(WHIP_ONE_HOUR_STATS));
  });

  it("keeps the stats while the minute refresh loads", async () => {
    await openWithChart(WHIP, WHIP_STATS);

    const releaseRefresh = holdNextChart();
    detailPanel.setItems([WHIP, GODSWORD]);
    expect(renderChartMock).toHaveBeenLastCalledWith(
      expect.anything(),
      WHIP.id,
      "5m",
      { silent: true },
    );
    expect(readTiles()).toEqual(tilesFor(WHIP_STATS));

    await releaseRefresh(WHIP_REFRESHED_STATS);
    expect(readTiles()).toEqual(tilesFor(WHIP_REFRESHED_STATS));
  });
});
