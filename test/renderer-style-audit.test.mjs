import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import {
  auditRendererStyles,
  buildRendererStyleHoverStateExpression,
  buildRendererStyleAuditReport,
  buildRendererStylePageSnapshotExpression,
  isVisibleThemedHover,
  navigateToUtilityPage,
  performRendererStyleHoverCheck,
  RENDERER_STYLE_AUDIT_HOVER_PLAN,
  RENDERER_STYLE_AUDIT_PAGE_PLAN,
} from "../src/renderer-style-audit.mjs";

const auditScriptPath = fileURLToPath(new URL("../scripts/audit-renderer-styles.mjs", import.meta.url));

function createCleanPages() {
  return RENDERER_STYLE_AUDIT_PAGE_PLAN.map(({ label }, index) => ({
    auxiliaryLayerIssues: [],
    label,
    lowContrastControls: [],
    path: `/audit-page-${index}`,
    persistentInlineBackgrounds: [],
    skinVersion: 15,
  }));
}

function createCleanHoverChecks() {
  return RENDERER_STYLE_AUDIT_HOVER_PLAN.map(({ label }) => ({
    after: "rgba(0, 0, 0, 0)",
    before: "rgba(0, 0, 0, 0)",
    entered: true,
    exited: true,
    label,
    persistentInlineBackground: false,
    visible: true,
    workspaceActionOverlaps: [],
  }));
}

test("renderer style audit covers every supported application surface exactly once", () => {
  const pageLabels = RENDERER_STYLE_AUDIT_PAGE_PLAN.map(({ label }) => label);
  const hoverLabels = RENDERER_STYLE_AUDIT_HOVER_PLAN.map(({ label }) => label);

  assert.equal(pageLabels.length, 22);
  assert.equal(new Set(pageLabels).size, pageLabels.length);
  assert.deepEqual(pageLabels.slice(0, 3), ["settings:通用", "settings:主机", "settings:外观"]);
  assert.deepEqual(pageLabels.slice(-3), ["workspace", "history", "schedules"]);
  assert.deepEqual(hoverLabels, [
    "sidebar:new-workspace",
    "sidebar:history",
    "sidebar:schedules",
    "sidebar:workspace-row",
    "settings:navigation",
  ]);
});

test("renderer audit settings pages follow the Paseo 0.17.6 settings sections", () => {
  // Paseo 0.17.6 (#10933): SETTINGS_SECTION_SLUGS and HOST_SECTION_SLUGS in
  // packages/app/src/utils/host-routes.ts. Legacy slugs only redirect, so
  // auditing them would audit a different page under the old name.
  const applicationPaths = RENDERER_STYLE_AUDIT_PAGE_PLAN
    .filter(({ kind }) => kind === "application-setting")
    .map(({ path }) => path);
  assert.deepEqual(applicationPaths, [
    "/settings/general",
    "/settings/hosts",
    "/settings/appearance",
    "/settings/sidebar",
    "/settings/chat",
    "/settings/shortcuts",
    "/settings/notifications",
    "/settings/about",
  ]);
  const hostPages = RENDERER_STYLE_AUDIT_PAGE_PLAN.filter(({ kind }) => kind === "host-setting");
  assert.deepEqual(hostPages.map(({ pathSuffix }) => pathSuffix), [
    "providers",
    "agent-profiles",
    "tools",
    "projects",
    "workspaces",
    "voice",
    "usage",
    "terminals",
    "plugins",
    "devices",
    "daemon",
  ]);
  for (const page of hostPages) {
    assert.equal(page.testIdentifier, `settings-host-section-${page.pathSuffix}`);
  }
});

test("renderer audit reaches General in an English settings sidebar", async () => {
  let generalClicks = 0;
  const originalPath = "/settings/general";
  const generalButton = {
    textContent: "General",
    getBoundingClientRect: () => ({ left: 80 }),
    click: () => { generalClicks += 1; },
  };
  const session = {
    close: () => {},
    evaluate: async (expression) => {
      if (expression === "window.location.pathname") return originalPath;
      if (expression.includes("sidebarScrollTop:")) {
        return { path: originalPath, sidebarScrollTop: 0 };
      }
      if (expression.includes("const element =")) {
        return vm.runInNewContext(expression, {
          document: { querySelectorAll: () => [generalButton] },
        });
      }
      if (expression.includes("const label =")) throw new Error("first settings page reached");
      return true;
    },
    movePointer: async () => {},
  };

  const report = await auditRendererStyles({ openSession: async () => session, wait: async () => {} });

  assert.ok(generalClicks > 0);
  assert.ok(report.failures.some(({ message }) => message === "first settings page reached"));
  assert.equal(report.restoredPath, originalPath);
});

test("cold audit resets and reinjects on the target page before taking its snapshot", async () => {
  const originalPath = "/settings/general";
  let currentPath = originalPath;
  const events = [];
  const session = {
    close: () => {},
    evaluate: async (expression) => {
      if (expression === "window.location.pathname") return currentPath;
      if (expression.includes("sidebarScrollTop:")) {
        return { path: currentPath, sidebarScrollTop: 0 };
      }
      if (expression.includes("root?.style.removeProperty")) {
        events.push("reset");
        return { skinInstalled: false, overlayPresent: false, stylePresent: false };
      }
      if (expression === "cold-injection-probe") {
        events.push("inject");
        return true;
      }
      if (expression.includes("expectedThemeId:")) {
        events.push("verify");
        return { pass: true, themeId: "greenhouse" };
      }
      if (expression.includes("const element =")) {
        if (expression.includes("settings-back-to-workspace")) currentPath = "/new";
        if (expression.includes("sidebar-settings")) currentPath = originalPath;
        return true;
      }
      if (expression.includes("const label =")) {
        events.push("snapshot");
        throw new Error("first cold page captured");
      }
      return true;
    },
    movePointer: async () => {},
  };

  const report = await auditRendererStyles({
    coldInjectEachPage: true,
    expectedThemeId: "greenhouse",
    injectionSource: "cold-injection-probe",
    openSession: async () => session,
    wait: async () => {},
  });

  assert.deepEqual(events.slice(0, 4), ["reset", "inject", "verify", "snapshot"]);
  assert.ok(report.failures.some(({ message }) => message === "first cold page captured"));
});

test("renderer audit finds the Appearance hover target in English and Chinese", () => {
  const selector = RENDERER_STYLE_AUDIT_HOVER_PLAN.find(
    ({ label }) => label === "settings:navigation",
  ).selectorExpression;

  for (const textContent of ["Appearance", "外观"]) {
    const button = { textContent };
    const selected = vm.runInNewContext(selector, {
      document: { querySelectorAll: () => [button] },
    });
    assert.equal(selected, button, `Could not find ${textContent}`);
  }
});

test("renderer audit hovers a workspace row that is not covered by the sidebar header", () => {
  const selector = RENDERER_STYLE_AUDIT_HOVER_PLAN.find(
    ({ label }) => label === "sidebar:workspace-row",
  ).selectorExpression;
  const header = { id: "sidebar-sessions" };
  const createRow = (top) => {
    const row = {
      contains: (node) => node === row,
      getAttribute: () => "false",
      getBoundingClientRect: () => ({ bottom: top + 36, height: 36, left: 8, top, width: 302 }),
    };
    return row;
  };
  // Scrolled under the sticky header: inside the viewport, but its centre hits History.
  const covered = createRow(29);
  const exposed = createRow(240);

  const selected = vm.runInNewContext(selector, {
    document: {
      elementFromPoint: (x, y) => (y < 120 ? header : exposed),
      querySelectorAll: () => [covered, exposed],
    },
    innerHeight: 900,
  });

  assert.equal(selected, exposed);
});

// Paseo 0.13 lets the user hide built-in sidebar entries; the page stays routable.
function createHiddenSchedulesRenderer({ hiddenKeys = ["schedules"] } = {}) {
  const state = { commandCenterOpen: false, focused: false, path: "/h/server/workspace/one", typed: "" };
  const settings = {
    sidebarNavItems: ["new-workspace", "history", "search", "schedules"].map((key) => ({
      key,
      visible: !hiddenKeys.includes(key),
    })),
  };
  const document = {
    querySelector(selector) {
      if (selector.includes("sidebar-search")) {
        return { click: () => { state.commandCenterOpen = true; } };
      }
      if (selector.includes("command-center-input")) {
        return state.commandCenterOpen ? { focus: () => { state.focused = true; } } : null;
      }
      return null;
    },
    querySelectorAll(selector) {
      if (!selector.includes("command-center-results") || state.typed !== "schedules") return [];
      return [
        { textContent: "操作" },
        { textContent: "计划", click: () => { state.path = "/schedules"; state.commandCenterOpen = false; } },
      ];
    },
  };
  const context = {
    document,
    localStorage: { getItem: (key) => (key === "@paseo:app-settings" ? JSON.stringify(settings) : null) },
    window: { get location() { return { pathname: state.path }; } },
  };
  const session = {
    close: () => {},
    evaluate: async (expression) => vm.runInNewContext(expression, context),
    insertText: async (text) => { if (state.focused) state.typed = text; },
    movePointer: async () => {},
  };
  return { session, state };
}

const schedulesPage = () => RENDERER_STYLE_AUDIT_PAGE_PLAN.find(({ label }) => label === "schedules");

test("renderer audit reaches a sidebar entry the user hid through the command center", async () => {
  const { session, state } = createHiddenSchedulesRenderer();

  const result = await navigateToUtilityPage(session, schedulesPage(), async () => {});

  assert.deepEqual(result, { entry: "command-center", path: "/schedules" });
  assert.equal(state.typed, "schedules");
});

test("renderer audit still fails when a sidebar entry vanished without a hidden preference", async () => {
  const { session, state } = createHiddenSchedulesRenderer({ hiddenKeys: [] });

  await assert.rejects(
    navigateToUtilityPage(session, schedulesPage(), async () => {}),
    /navigation target was not found/,
  );
  assert.equal(state.commandCenterOpen, false);
});

test("renderer hover check skips only a sidebar entry the user hid", async () => {
  const hoverPlan = RENDERER_STYLE_AUDIT_HOVER_PLAN.find(({ label }) => label === "sidebar:schedules");

  const hidden = await performRendererStyleHoverCheck(
    createHiddenSchedulesRenderer().session, hoverPlan, async () => {},
  );
  const vanished = await performRendererStyleHoverCheck(
    createHiddenSchedulesRenderer({ hiddenKeys: [] }).session, hoverPlan, async () => {},
  );

  assert.equal(hidden.skipped, "hidden-by-preference");
  assert.equal(vanished.skipped, undefined);
  assert.equal(vanished.entered, false);
});

test("renderer style audit report lists hidden-entry hovers without failing them", () => {
  const hoverChecks = createCleanHoverChecks();
  const index = hoverChecks.findIndex(({ label }) => label === "sidebar:schedules");
  const skipped = { ...hoverChecks[index], entered: false, exited: false, visible: false };
  const reportFor = (reason) => buildRendererStyleAuditReport({
    hoverChecks: hoverChecks.map((check, position) =>
      position === index ? { ...skipped, skipped: reason } : check),
    originalPath: "/new",
    pages: createCleanPages(),
    restoredPath: "/new",
  });

  const hidden = reportFor("hidden-by-preference");
  const other = reportFor("anything-else");

  assert.equal(hidden.pass, true);
  assert.deepEqual(hidden.skippedHoverChecks, [
    { hover: "sidebar:schedules", reason: "hidden-by-preference" },
  ]);
  assert.equal(other.pass, false);
  assert.ok(other.failures.some(({ code }) => code === "hover-not-entered"));
});

test("renderer page snapshot expression is self-contained renderer JavaScript", () => {
  const expression = buildRendererStylePageSnapshotExpression("settings:通用");

  assert.doesNotThrow(() => new Function(`return ${expression}`));
  assert.match(expression, /lowContrastControls/);
  assert.match(expression, /persistentInlineBackgrounds/);
  assert.match(expression, /sidebar-scrim-/);
  assert.match(expression, /4\.5/);
});

test("renderer page snapshot does not treat an icon aria-label as visible text", () => {
  const iconButton = {
    childNodes: [],
    getAttribute: (name) => name === "aria-label" ? "停止 Agent" : null,
    getBoundingClientRect: () => ({
      bottom: 120,
      height: 20,
      left: 100,
      right: 120,
      top: 100,
      width: 20,
    }),
    querySelectorAll: () => [],
    style: { getPropertyPriority: () => "" },
    textContent: "",
  };
  const expression = buildRendererStylePageSnapshotExpression("workspace");
  const result = vm.runInNewContext(expression, {
    document: {
      querySelectorAll: (selector) => selector.startsWith("button,") ? [iconButton] : [],
    },
    getComputedStyle: () => ({
      backgroundColor: "rgb(220, 38, 38)",
      color: "rgb(0, 0, 0)",
      display: "block",
      stopColor: "transparent",
      visibility: "visible",
    }),
    innerHeight: 800,
    innerWidth: 1200,
    Node: { TEXT_NODE: 3 },
    window: { __PASEO_STAGE_BLACK_GOLD_SKIN__: { version: 17 }, location: { pathname: "/workspace" } },
  });

  assert.deepEqual(JSON.parse(JSON.stringify(result.lowContrastControls)), []);
});

test("renderer hover visibility rejects imperceptible and native opaque backgrounds", () => {
  assert.equal(
    isVisibleThemedHover(
      "rgba(0, 0, 0, 0)",
      "color(srgb 0.188235 0.54902 0.792157 / 0.14)",
      true,
    ),
    true,
  );
  assert.equal(
    isVisibleThemedHover(
      "rgba(0, 0, 0, 0)",
      "color(srgb 0.188235 0.54902 0.792157 / 0.04)",
      true,
    ),
    false,
  );
  assert.equal(isVisibleThemedHover("rgba(0, 0, 0, 0)", "rgb(233, 233, 236)", true), false);
  assert.equal(
    isVisibleThemedHover(
      "rgba(0, 0, 0, 0)",
      "color(srgb 0.188235 0.54902 0.792157 / 0.14)",
      false,
    ),
    false,
  );
});

test("renderer hover probe measures workspace statistics covered by the trailing action", () => {
  const statisticsLabel = {
    childNodes: [{ nodeType: 3, textContent: "-17.4k" }],
    getBoundingClientRect: () => ({ bottom: 440, left: 390.31, right: 424.54, top: 426 }),
    getAttribute: () => null,
  };
  const workspaceAction = {
    childNodes: [],
    getBoundingClientRect: () => ({ bottom: 441, left: 413.54, right: 431.54, top: 423 }),
    getAttribute: (name) => name === "data-testid"
      ? "sidebar-workspace-kebab-server:workspace"
      : null,
  };
  const trailingScrim = {
    childNodes: [],
    getAttribute: () => "sidebar-workspace-trailing-scrim",
  };
  const row = {
    closest: () => null,
    matches: (selector) => selector === "[data-testid^=\"sidebar-workspace-row-\"]" || selector === ":hover",
    querySelectorAll: (selector) => {
      if (selector === "[data-testid^=\"sidebar-workspace-kebab-\"]") return [workspaceAction];
      if (selector === "[data-testid=\"sidebar-workspace-trailing-scrim\"]") return [trailingScrim];
      if (selector === "*") return [statisticsLabel, trailingScrim, workspaceAction];
      return [];
    },
    style: {
      getPropertyPriority: () => "",
      getPropertyValue: () => "",
    },
  };
  const expression = buildRendererStyleHoverStateExpression(
    `document.querySelector('[data-testid="target"]')`,
  );

  const result = vm.runInNewContext(expression, {
    document: { querySelector: () => row },
    getComputedStyle: (element) => ({
      backgroundColor: "transparent",
      display: element === trailingScrim ? "flex" : "block",
      stopColor: "transparent",
    }),
    Node: { TEXT_NODE: 3 },
  });

  assert.deepEqual(JSON.parse(JSON.stringify(result.auxiliaryLayerIssues)), [
    { kind: "workspace-trailing-scrim", value: "flex" },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.workspaceActionOverlaps)), [
    {
      actionTestId: "sidebar-workspace-kebab-server:workspace",
      overlapHeight: 14,
      overlapWidth: 11,
      text: "-17.4k",
    },
  ]);
});

test("renderer style audit rejects workspace statistics covered by the trailing action", () => {
  const hoverChecks = createCleanHoverChecks();
  const workspaceHover = hoverChecks.find(({ label }) => label === "sidebar:workspace-row");
  workspaceHover.workspaceActionOverlaps = [
    {
      actionTestId: "sidebar-workspace-kebab-server:workspace",
      overlapHeight: 14,
      overlapWidth: 11,
      text: "-17.4k",
    },
  ];

  const report = buildRendererStyleAuditReport({
    hoverChecks,
    originalPath: "/h/server/workspace/workspace-id",
    originalSidebarScrollTop: 240,
    pages: createCleanPages(),
    restoredPath: "/h/server/workspace/workspace-id",
    restoredSidebarScrollTop: 240,
  });

  assert.equal(report.pass, false);
  assert.deepEqual(report.failures, [
    {
      actionTestId: "sidebar-workspace-kebab-server:workspace",
      code: "workspace-action-overlap",
      hover: "sidebar:workspace-row",
      overlapHeight: 14,
      overlapWidth: 11,
      text: "-17.4k",
    },
  ]);
});

test("renderer style audit report rejects contrast, hover, auxiliary layer, and restoration regressions", () => {
  const pages = createCleanPages();
  pages[0].lowContrastControls.push({ contrast: 1.21, text: "中断" });
  pages[18].auxiliaryLayerIssues.push({ kind: "workspace-scrim", value: "rgb(233, 233, 236)" });
  pages[19].persistentInlineBackgrounds.push({ text: "计划" });
  const hoverChecks = createCleanHoverChecks();
  hoverChecks[0] = {
    ...hoverChecks[0],
    entered: false,
    exited: false,
    persistentInlineBackground: true,
    visible: false,
  };

  const report = buildRendererStyleAuditReport({
    hoverChecks,
    originalPath: "/h/server/workspace/workspace-id",
    originalSidebarScrollTop: 240,
    pages,
    restoredPath: "/settings/general",
    restoredSidebarScrollTop: 0,
  });

  assert.equal(report.pass, false);
  assert.deepEqual(new Set(report.failures.map(({ code }) => code)), new Set([
    "auxiliary-layer",
    "hover-not-entered",
    "hover-not-exited",
    "hover-not-visible",
    "incomplete-restoration",
    "incomplete-scroll-restoration",
    "low-contrast",
    "persistent-hover-background",
  ]));
});

test("renderer style audit report passes complete clean coverage", () => {
  const report = buildRendererStyleAuditReport({
    hoverChecks: createCleanHoverChecks(),
    originalPath: "/h/server/workspace/workspace-id",
    originalSidebarScrollTop: 240,
    pages: createCleanPages(),
    restoredPath: "/h/server/workspace/workspace-id",
    restoredSidebarScrollTop: 240,
  });

  assert.equal(report.pass, true);
  assert.equal(report.pageCount, 22);
  assert.equal(report.hoverCheckCount, 5);
  assert.equal(report.restoredSidebarScrollTop, 240);
  assert.deepEqual(report.failures, []);
});

test("renderer style audit CLI exposes help without connecting to Paseo", () => {
  const help = spawnSync(process.execPath, [auditScriptPath, "--help"], { encoding: "utf8" });
  const invalidPort = spawnSync(process.execPath, [auditScriptPath, "--port", "80"], {
    encoding: "utf8",
  });

  assert.equal(help.status, 0);
  assert.match(help.stdout, /npm run audit:renderer/);
  assert.match(help.stdout, /--cold-inject/);
  assert.match(help.stdout, /--theme/);
  assert.equal(invalidPort.status, 1);
  assert.match(invalidPort.stderr, /Invalid CDP port/);
});
