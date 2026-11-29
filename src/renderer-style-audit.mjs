import { setTimeout as delay } from "node:timers/promises";

import { openPaseoRendererSession } from "./cdp-client.mjs";
import {
  buildStageBlackGoldResetSource,
  buildStageBlackGoldVerificationSource,
} from "./stage-black-gold-skin.mjs";

// Paseo 0.17.6 (#10933) settings sections, in sidebar order: SETTINGS_SECTION_SLUGS and
// HOST_SECTION_SLUGS in packages/app/src/utils/host-routes.ts, zh-CN labels from
// settings.sections / settings.hostSections. Older slugs (editor, integrations, permissions,
// diagnostics, host, connections, pair-device, agents) only redirect, so they are not listed.
const APPLICATION_SECTION_DEFINITIONS = [
  ["settings:通用", "通用", "/settings/general"],
  ["settings:主机", "主机", "/settings/hosts"],
  ["settings:外观", "外观", "/settings/appearance"],
  ["settings:侧边栏", "侧边栏", "/settings/sidebar"],
  ["settings:聊天与面板", "聊天与面板", "/settings/chat"],
  ["settings:快捷键", "快捷键", "/settings/shortcuts"],
  ["settings:通知", "通知", "/settings/notifications"],
  ["settings:关于", "关于", "/settings/about"],
];

const HOST_SECTION_DEFINITIONS = [
  ["host:Providers", "providers"],
  ["host:智能体配置文件", "agent-profiles"],
  ["host:工具与提示词", "tools"],
  ["host:项目", "projects"],
  ["host:Workspaces", "workspaces"],
  ["host:语音", "voice"],
  ["host:使用情况", "usage"],
  ["host:Terminals", "terminals"],
  ["host:插件", "plugins"],
  ["host:设备", "devices"],
  ["host:守护进程", "daemon"],
].map(([label, pathSuffix]) => [label, `settings-host-section-${pathSuffix}`, pathSuffix]);

export const RENDERER_STYLE_AUDIT_PAGE_PLAN = Object.freeze([
  ...APPLICATION_SECTION_DEFINITIONS.map(([label, text, path]) =>
    Object.freeze({ kind: "application-setting", label, path, text }),
  ),
  ...HOST_SECTION_DEFINITIONS.map(([label, testIdentifier, pathSuffix]) =>
    Object.freeze({ kind: "host-setting", label, pathSuffix, testIdentifier }),
  ),
  Object.freeze({ kind: "workspace", label: "workspace" }),
  Object.freeze({
    kind: "utility",
    label: "history",
    navigationKey: "history",
    path: "/sessions",
    testIdentifier: "sidebar-sessions",
  }),
  Object.freeze({
    commandCenter: Object.freeze({ labels: Object.freeze(["计划", "Schedules"]), query: "schedules" }),
    kind: "utility",
    label: "schedules",
    navigationKey: "schedules",
    path: "/schedules",
    testIdentifier: "sidebar-schedules",
  }),
]);

export const RENDERER_STYLE_AUDIT_HOVER_PLAN = Object.freeze([
  Object.freeze({
    label: "sidebar:new-workspace",
    navigationKey: "new-workspace",
    selectorExpression: `document.querySelector('[data-testid="sidebar-global-new-workspace"]')`,
  }),
  Object.freeze({
    label: "sidebar:history",
    navigationKey: "history",
    selectorExpression: `document.querySelector('[data-testid="sidebar-sessions"]')`,
  }),
  Object.freeze({
    label: "sidebar:schedules",
    navigationKey: "schedules",
    selectorExpression: `document.querySelector('[data-testid="sidebar-schedules"]')`,
  }),
  Object.freeze({
    label: "sidebar:workspace-row",
    selectorExpression: `[...document.querySelectorAll('[data-testid^="sidebar-workspace-row-"]')].find((element) => {
      const rectangle = element.getBoundingClientRect();
      // A row scrolled under the sticky sidebar header is inside the viewport
      // but its centre belongs to another control, so hit-test it.
      return element.getAttribute('aria-selected') !== 'true' &&
        rectangle.width > 0 && rectangle.height > 0 &&
        rectangle.top >= 0 && rectangle.bottom <= innerHeight &&
        element.contains(document.elementFromPoint(
          rectangle.left + rectangle.width / 2,
          rectangle.top + rectangle.height / 2,
        ));
    })`,
  }),
  Object.freeze({
    label: "settings:navigation",
    selectorExpression: `[...document.querySelectorAll('[data-testid="settings-sidebar"] button')].find((element) => ['外观', 'Appearance'].includes(element.textContent?.trim()))`,
  }),
]);

const SETTINGS_HOVER_LABEL = "settings:navigation";
const AUDIT_STABILIZER_IDENTIFIER = "paseo-renderer-style-audit-stabilizer";
const INTERACTION_DELAY_MILLISECONDS = 180;
const HOVER_MAX_ATTEMPTS = 4;
const NAVIGATION_POLL_MILLISECONDS = 50;
const NAVIGATION_TIMEOUT_MILLISECONDS = 2_500;
export const HIDDEN_BY_PREFERENCE = "hidden-by-preference";

// Paseo 0.13+ stores per-entry sidebar visibility in app settings. Only an
// explicit `visible: false` counts; a missing entry without it is a regression.
export function buildSidebarNavHiddenExpression(navigationKey) {
  return `(() => {
    try {
      const settings = JSON.parse(localStorage.getItem('@paseo:app-settings') ?? 'null');
      const items = settings?.sidebarNavItems;
      return Array.isArray(items) &&
        items.some((item) => item?.key === ${JSON.stringify(navigationKey)} && item.visible === false);
    } catch {
      return false;
    }
  })()`;
}

function buildClickExpression(elementExpression) {
  return `(() => {
    const element = ${elementExpression};
    if (!element) return false;
    element.click();
    return true;
  })()`;
}

function buildCurrentPathExpression() {
  return "window.location.pathname";
}

function buildCaptureStateExpression() {
  return `(() => ({
    path: window.location.pathname,
    sidebarScrollTop: document.querySelector('[data-testid="sidebar-project-workspace-list-scroll"]')?.scrollTop ?? null,
  }))()`;
}

function buildRestoreScrollExpression(scrollTop) {
  return `(() => {
    const element = document.querySelector('[data-testid="sidebar-project-workspace-list-scroll"]');
    if (!element || ${JSON.stringify(scrollTop)} === null) return false;
    element.scrollTop = ${JSON.stringify(scrollTop)};
    return true;
  })()`;
}

function buildInstallAuditStabilizerExpression() {
  return `(() => {
    document.getElementById(${JSON.stringify(AUDIT_STABILIZER_IDENTIFIER)})?.remove();
    const style = document.createElement('style');
    style.id = ${JSON.stringify(AUDIT_STABILIZER_IDENTIFIER)};
    style.textContent = [
      '#root [data-testid^="sidebar-workspace-row-"]',
      '#root [data-testid^="sidebar-project-row-"]',
      '#root [data-testid^="sidebar-project-new-workspace-row-"]',
      '#root [data-testid="sidebar-global-new-workspace"]',
      '#root [data-testid="sidebar-sessions"]',
      '#root [data-testid="sidebar-schedules"]',
      '#root [data-testid="settings-sidebar"] button',
    ].join(', ') + ' { animation: none !important; transition: none !important; }';
    document.head.append(style);
    return true;
  })()`;
}

function buildRemoveAuditStabilizerExpression() {
  return `document.getElementById(${JSON.stringify(AUDIT_STABILIZER_IDENTIFIER)})?.remove() ?? false`;
}

export function buildRendererStylePageSnapshotExpression(label) {
  return String.raw`(() => {
    const label = ${JSON.stringify(label)};
    const parseColor = (value) => {
      const rgb = String(value).match(/^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ /,]+([\d.]+))?\s*\)$/);
      if (rgb) {
        return {
          alpha: rgb[4] === undefined ? 1 : Number(rgb[4]),
          blue: Number(rgb[3]),
          green: Number(rgb[2]),
          red: Number(rgb[1]),
        };
      }
      const srgb = String(value).match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/);
      if (!srgb) return null;
      return {
        alpha: srgb[4] === undefined ? 1 : Number(srgb[4]),
        blue: Number(srgb[3]) * 255,
        green: Number(srgb[2]) * 255,
        red: Number(srgb[1]) * 255,
      };
    };
    const composite = (foreground, background) => ({
      alpha: 1,
      blue: foreground.blue * foreground.alpha + background.blue * (1 - foreground.alpha),
      green: foreground.green * foreground.alpha + background.green * (1 - foreground.alpha),
      red: foreground.red * foreground.alpha + background.red * (1 - foreground.alpha),
    });
    const linear = (channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (color) =>
      0.2126 * linear(color.red) + 0.7152 * linear(color.green) + 0.0722 * linear(color.blue);
    const contrast = (left, right) => {
      const leftLuminance = luminance(left);
      const rightLuminance = luminance(right);
      return (Math.max(leftLuminance, rightLuminance) + 0.05) /
        (Math.min(leftLuminance, rightLuminance) + 0.05);
    };
    const isVisible = (element) => {
      const rectangle = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rectangle.width > 0 && rectangle.height > 0 &&
        rectangle.bottom > 0 && rectangle.top < innerHeight &&
        rectangle.right > 0 && rectangle.left < innerWidth &&
        style.display !== 'none' && style.visibility !== 'hidden';
    };
    const interactiveSelector =
      'button, a[href], [role="button"], [role="menuitem"], [role="option"], [role="tab"], [role="treeitem"], [aria-selected]';
    const controls = [...document.querySelectorAll(interactiveSelector)].filter(isVisible);
    const normalizedControls = controls.map((element) => {
      const style = getComputedStyle(element);
      const labelElement = [element, ...element.querySelectorAll('*')].find((candidate) =>
        [...candidate.childNodes].some((node) =>
          node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
        ),
      ) ?? null;
      const text = (labelElement?.textContent || '')
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 120);
      const background = parseColor(style.backgroundColor);
      const foreground = labelElement ? parseColor(getComputedStyle(labelElement).color) : null;
      const compositedForeground = background && foreground
        ? composite(foreground, background)
        : null;
      const ratio = background?.alpha >= 0.7 && compositedForeground
        ? contrast(background, compositedForeground)
        : null;
      const maximum = background
        ? Math.max(background.red, background.green, background.blue)
        : 0;
      const minimum = background
        ? Math.min(background.red, background.green, background.blue)
        : 0;
      const saturation = maximum === 0 ? 0 : (maximum - minimum) / maximum;
      return {
        ariaLabel: element.getAttribute('aria-label'),
        background: style.backgroundColor,
        color: labelElement ? getComputedStyle(labelElement).color : null,
        contrast: ratio === null ? null : Number(ratio.toFixed(2)),
        dataTestId: element.getAttribute('data-testid'),
        hasPersistentInlineBackground:
          element.style.getPropertyPriority('background-color') === 'important' &&
          background?.alpha > 0.03 && saturation < 0.22,
        text,
      };
    });
    const lowContrastControls = normalizedControls.filter((control) =>
      control.text && control.contrast !== null && control.contrast < 4.5,
    );
    const persistentInlineBackgrounds = normalizedControls.filter((control) =>
      control.hasPersistentInlineBackground,
    );
    const auxiliaryLayerIssues = [];
    for (const stop of document.querySelectorAll('[id^="sidebar-scrim-"] stop')) {
      const stopColor = getComputedStyle(stop).stopColor;
      const parsed = parseColor(stopColor);
      if (!parsed || parsed.alpha > 0.03) {
        auxiliaryLayerIssues.push({ kind: 'workspace-scrim', value: stopColor });
      }
    }
    for (const kebab of document.querySelectorAll('[data-testid^="sidebar-workspace-kebab-"]')) {
      const backgroundColor = getComputedStyle(kebab).backgroundColor;
      const parsed = parseColor(backgroundColor);
      if (!parsed || parsed.alpha > 0.03) {
        auxiliaryLayerIssues.push({ kind: 'workspace-kebab', value: backgroundColor });
      }
    }
    return {
      auxiliaryLayerIssues,
      label,
      lowContrastControls,
      path: window.location.pathname,
      persistentInlineBackgrounds,
      skinVersion: window.__PASEO_STAGE_BLACK_GOLD_SKIN__?.version ?? null,
    };
  })()`;
}

function buildHoverLocateExpression(selectorExpression) {
  return `(() => {
    const element = ${selectorExpression};
    if (!element) return null;
    const rectangle = element.getBoundingClientRect();
    return {
      background: getComputedStyle(element).backgroundColor,
      rectangle: rectangle.toJSON(),
    };
  })()`;
}

export function buildRendererStyleHoverStateExpression(selectorExpression) {
  return `(() => {
    const element = ${selectorExpression};
    if (!element) return null;
    const row = element.matches('[data-testid^="sidebar-workspace-row-"]')
      ? element
      : element.closest('[data-testid^="sidebar-workspace-row-"]');
    const auxiliaryLayerIssues = [];
    if (row) {
      for (const stop of row.querySelectorAll('[id^="sidebar-scrim-"] stop')) {
        const value = getComputedStyle(stop).stopColor;
        if (value !== 'rgba(0, 0, 0, 0)' && value !== 'transparent') {
          auxiliaryLayerIssues.push({ kind: 'workspace-scrim', value });
        }
      }
      for (const scrim of row.querySelectorAll('[data-testid="sidebar-workspace-trailing-scrim"]')) {
        const value = getComputedStyle(scrim).display;
        if (value !== 'none') {
          auxiliaryLayerIssues.push({ kind: 'workspace-trailing-scrim', value });
        }
      }
      for (const kebab of row.querySelectorAll('[data-testid^="sidebar-workspace-kebab-"]')) {
        const value = getComputedStyle(kebab).backgroundColor;
        if (value !== 'rgba(0, 0, 0, 0)' && value !== 'transparent') {
          auxiliaryLayerIssues.push({ kind: 'workspace-kebab', value });
        }
      }
    }
    const workspaceActionOverlaps = [];
    if (row) {
      const textElements = [...row.querySelectorAll('*')].map((candidate) => {
        const text = [...candidate.childNodes]
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent || '')
          .join(' ')
          .trim()
          .replace(/\s+/g, ' ');
        return { candidate, text };
      }).filter(({ text }) => text);
      for (const action of row.querySelectorAll('[data-testid^="sidebar-workspace-kebab-"]')) {
        const actionRectangle = action.getBoundingClientRect();
        for (const { candidate, text } of textElements) {
          if (
            candidate === action ||
            action.contains?.(candidate) ||
            candidate.contains?.(action)
          ) {
            continue;
          }
          const textRectangle = candidate.getBoundingClientRect();
          const overlapWidth = Math.max(
            0,
            Math.min(textRectangle.right, actionRectangle.right) -
              Math.max(textRectangle.left, actionRectangle.left),
          );
          const overlapHeight = Math.max(
            0,
            Math.min(textRectangle.bottom, actionRectangle.bottom) -
              Math.max(textRectangle.top, actionRectangle.top),
          );
          if (overlapWidth > 0 && overlapHeight > 0) {
            workspaceActionOverlaps.push({
              actionTestId: action.getAttribute('data-testid'),
              overlapHeight: Number(overlapHeight.toFixed(2)),
              overlapWidth: Number(overlapWidth.toFixed(2)),
              text,
            });
          }
        }
      }
    }
    return {
      auxiliaryLayerIssues,
      background: getComputedStyle(element).backgroundColor,
      hover: element.matches(':hover'),
      inlineBackgroundPriority: element.style.getPropertyPriority('background-color'),
      inlineBackgroundValue: element.style.getPropertyValue('background-color'),
      workspaceActionOverlaps,
    };
  })()`;
}

function normalizeCssColor(value) {
  return String(value).replace(/\s+/g, " ").trim();
}

function resolveCssAlpha(value) {
  const color = normalizeCssColor(value).toLowerCase();
  if (color === "transparent") return 0;

  const functionalColor = color.match(/^([a-z]+)\((.*)\)$/);
  if (!functionalColor) return null;
  const [, functionName, components] = functionalColor;
  const slashAlpha = components.match(/\/\s*([+-]?(?:\d*\.)?\d+%?)\s*$/)?.[1];
  const commaAlpha =
    functionName === "rgba" ? components.split(",").at(-1)?.trim() : null;
  const alpha = slashAlpha ?? commaAlpha;
  if (alpha === null || alpha === undefined) return 1;

  const numericAlpha = Number.parseFloat(alpha);
  if (!Number.isFinite(numericAlpha)) return null;
  return alpha.endsWith("%") ? numericAlpha / 100 : numericAlpha;
}

export function isVisibleThemedHover(before, after, entered) {
  if (!entered || normalizeCssColor(before) === normalizeCssColor(after)) return false;
  const alpha = resolveCssAlpha(after);
  return alpha !== null && alpha >= 0.1 && alpha <= 0.3;
}

async function waitForPath(session, predicate, wait) {
  const deadline = Date.now() + NAVIGATION_TIMEOUT_MILLISECONDS;
  let path = null;
  while (Date.now() < deadline) {
    path = await session.evaluate(buildCurrentPathExpression());
    if (predicate(path)) return path;
    await wait(NAVIGATION_POLL_MILLISECONDS);
  }
  path = await session.evaluate(buildCurrentPathExpression());
  if (predicate(path)) return path;
  throw new Error(`Renderer audit navigation timed out at ${path}`);
}

async function clickAndWait(session, elementExpression, pathPredicate, wait) {
  const clicked = await session.evaluate(buildClickExpression(elementExpression));
  if (!clicked) {
    throw new Error(`Renderer audit navigation target was not found: ${elementExpression}`);
  }
  return waitForPath(session, pathPredicate, wait);
}

async function ensureSettings(session, wait) {
  const path = await session.evaluate(buildCurrentPathExpression());
  if (path.startsWith("/settings/")) return path;
  return clickAndWait(
    session,
    `document.querySelector('[data-testid="sidebar-settings"]')`,
    (candidate) => candidate.startsWith("/settings/"),
    wait,
  );
}

async function navigateToApplicationSetting(session, page, wait) {
  await ensureSettings(session, wait);
  const englishText = page.path.split("/").at(-1).replace(/^./, (character) => character.toUpperCase());
  return clickAndWait(
    session,
    `[...document.querySelectorAll('[data-testid="settings-sidebar"] button')].find((element) => ${JSON.stringify([page.text, englishText])}.includes(element.textContent?.trim()))`,
    (candidate) => candidate === page.path,
    wait,
  );
}

async function navigateToHostSetting(session, page, wait) {
  await ensureSettings(session, wait);
  return clickAndWait(
    session,
    `document.querySelector('[data-testid="${page.testIdentifier}"]')`,
    (candidate) => candidate.endsWith(`/${page.pathSuffix}`),
    wait,
  );
}

async function leaveSettings(session, wait) {
  const path = await session.evaluate(buildCurrentPathExpression());
  if (!path.startsWith("/settings/")) return path;
  return clickAndWait(
    session,
    `document.querySelector('[data-testid="settings-back-to-workspace"]')`,
    (candidate) => !candidate.startsWith("/settings/"),
    wait,
  );
}

async function waitForValue(session, expression, description, wait) {
  const deadline = Date.now() + NAVIGATION_TIMEOUT_MILLISECONDS;
  do {
    const value = await session.evaluate(expression);
    if (value) return value;
    await wait(NAVIGATION_POLL_MILLISECONDS);
  } while (Date.now() < deadline);
  const value = await session.evaluate(expression);
  if (value) return value;
  throw new Error(`Renderer audit timed out waiting for ${description}`);
}

export async function navigateToUtilityPage(session, page, wait) {
  const sidebarExpression = `document.querySelector('[data-testid="${page.testIdentifier}"]')`;
  const isTargetPath = (candidate) => candidate === page.path;
  if (await session.evaluate(buildClickExpression(sidebarExpression))) {
    return { entry: "sidebar", path: await waitForPath(session, isTargetPath, wait) };
  }
  const hidden = page.navigationKey && page.commandCenter
    ? await session.evaluate(buildSidebarNavHiddenExpression(page.navigationKey))
    : false;
  if (!hidden) {
    throw new Error(`Renderer audit navigation target was not found: ${sidebarExpression}`);
  }
  if (typeof session.insertText !== "function") {
    throw new Error("Renderer audit session cannot type into the command center");
  }
  if (!await session.evaluate(buildClickExpression(`document.querySelector('[data-testid="sidebar-search"]')`))) {
    throw new Error("Renderer audit could not open the command center");
  }
  await waitForValue(
    session,
    `(() => {
      const input = document.querySelector('[data-testid="command-center-input"]');
      if (!input) return false;
      input.focus();
      return true;
    })()`,
    "the command center input",
    wait,
  );
  await session.insertText(page.commandCenter.query);
  const resultExpression = `[...document.querySelectorAll('[data-testid="command-center-results"] [role="button"], [data-testid="command-center-results"] button')].find((element) => ${JSON.stringify(page.commandCenter.labels)}.includes(element.textContent?.trim()))`;
  await waitForValue(session, `Boolean(${resultExpression})`, `the ${page.label} command`, wait);
  const path = await clickAndWait(session, resultExpression, isTargetPath, wait);
  return { entry: "command-center", path };
}

export { performHoverCheck as performRendererStyleHoverCheck };

async function performHoverCheck(session, hoverPlan, wait) {
  let location = await session.evaluate(buildHoverLocateExpression(hoverPlan.selectorExpression));
  if (
    !location &&
    hoverPlan.navigationKey &&
    await session.evaluate(buildSidebarNavHiddenExpression(hoverPlan.navigationKey))
  ) {
    return { label: hoverPlan.label, skipped: HIDDEN_BY_PREFERENCE };
  }
  if (!location) {
    return {
      after: null,
      auxiliaryLayerIssues: [],
      before: null,
      entered: false,
      exited: false,
      label: hoverPlan.label,
      persistentInlineBackground: false,
      visible: false,
      workspaceActionOverlaps: [],
    };
  }

  let enteredState = null;
  for (let attempt = 1; attempt <= HOVER_MAX_ATTEMPTS; attempt += 1) {
    await session.movePointer(900, 110);
    await wait(INTERACTION_DELAY_MILLISECONDS + NAVIGATION_POLL_MILLISECONDS * attempt);
    location = await session.evaluate(buildHoverLocateExpression(hoverPlan.selectorExpression));
    if (!location) break;
    await session.movePointer(
      location.rectangle.left + location.rectangle.width / 2,
      location.rectangle.top + location.rectangle.height / 2,
    );
    await wait(INTERACTION_DELAY_MILLISECONDS + NAVIGATION_POLL_MILLISECONDS * attempt);
    enteredState = await session.evaluate(
      buildRendererStyleHoverStateExpression(hoverPlan.selectorExpression),
    );
    if (isVisibleThemedHover(location.background, enteredState?.background, enteredState?.hover)) {
      break;
    }
  }
  await session.movePointer(900, 110);
  await wait(INTERACTION_DELAY_MILLISECONDS);
  const exitedState = await session.evaluate(
    buildRendererStyleHoverStateExpression(hoverPlan.selectorExpression),
  );

  const before = normalizeCssColor(location.background);
  const after = normalizeCssColor(enteredState?.background);
  return {
    after,
    auxiliaryLayerIssues: enteredState?.auxiliaryLayerIssues ?? [],
    before,
    entered: enteredState?.hover === true,
    exited: exitedState === null || exitedState.hover === false,
    label: hoverPlan.label,
    persistentInlineBackground:
      enteredState?.inlineBackgroundPriority === "important" ||
      exitedState?.inlineBackgroundPriority === "important",
    visible: isVisibleThemedHover(before, after, enteredState?.hover),
    workspaceActionOverlaps: enteredState?.workspaceActionOverlaps ?? [],
  };
}

async function restoreOriginalState(session, originalState, wait) {
  await leaveSettings(session, wait);
  const originalPath = originalState.path;
  if (originalPath.includes("/workspace/")) {
    const workspaceIdentifier = originalPath.match(/\/workspace\/([^/?#]+)/)?.[1];
    if (workspaceIdentifier) {
      await clickAndWait(
        session,
        `document.querySelector('[data-testid$=":${workspaceIdentifier}"]')`,
        (candidate) => candidate === originalPath,
        wait,
      );
    }
  } else if (
    RENDERER_STYLE_AUDIT_PAGE_PLAN.some((page) => page.kind === "utility" && page.path === originalPath)
  ) {
    await navigateToUtilityPage(
      session,
      RENDERER_STYLE_AUDIT_PAGE_PLAN.find((page) => page.kind === "utility" && page.path === originalPath),
      wait,
    );
  } else if (originalPath === "/new" || originalPath === "/") {
    await clickAndWait(
      session,
      `document.querySelector('[data-testid="sidebar-global-new-workspace"]')`,
      (candidate) => candidate === originalPath || candidate === "/new",
      wait,
    );
  } else if (originalPath.startsWith("/settings/")) {
    await ensureSettings(session, wait);
    const applicationPage = RENDERER_STYLE_AUDIT_PAGE_PLAN.find(
      (page) => page.kind === "application-setting" && page.path === originalPath,
    );
    const hostPage = RENDERER_STYLE_AUDIT_PAGE_PLAN.find(
      (page) => page.kind === "host-setting" && originalPath.endsWith(`/${page.pathSuffix}`),
    );
    if (applicationPage) {
      await navigateToApplicationSetting(session, applicationPage, wait);
    } else if (hostPage) {
      await navigateToHostSetting(session, hostPage, wait);
    }
  }

  await session.evaluate(buildRestoreScrollExpression(originalState.sidebarScrollTop));
  return session.evaluate(buildCaptureStateExpression());
}

export function buildRendererStyleAuditReport({
  hoverChecks,
  originalPath,
  originalSidebarScrollTop = null,
  pages,
  restoredPath,
  restoredSidebarScrollTop = null,
  runtimeErrors = [],
}) {
  const failures = [];
  const expectedPageLabels = new Set(RENDERER_STYLE_AUDIT_PAGE_PLAN.map(({ label }) => label));
  const actualPageLabels = new Set(pages.map(({ label }) => label));
  if (
    pages.length !== expectedPageLabels.size ||
    actualPageLabels.size !== expectedPageLabels.size ||
    [...expectedPageLabels].some((label) => !actualPageLabels.has(label))
  ) {
    failures.push({ code: "incomplete-page-coverage", expected: expectedPageLabels.size, actual: pages.length });
  }

  const expectedHoverLabels = new Set(RENDERER_STYLE_AUDIT_HOVER_PLAN.map(({ label }) => label));
  const actualHoverLabels = new Set(hoverChecks.map(({ label }) => label));
  if (
    hoverChecks.length !== expectedHoverLabels.size ||
    [...expectedHoverLabels].some((label) => !actualHoverLabels.has(label))
  ) {
    failures.push({ code: "incomplete-hover-coverage", expected: expectedHoverLabels.size, actual: hoverChecks.length });
  }

  for (const page of pages) {
    for (const control of page.lowContrastControls ?? []) {
      failures.push({ code: "low-contrast", page: page.label, ...control });
    }
    for (const control of page.persistentInlineBackgrounds ?? []) {
      failures.push({ code: "persistent-hover-background", page: page.label, ...control });
    }
    for (const issue of page.auxiliaryLayerIssues ?? []) {
      failures.push({ code: "auxiliary-layer", page: page.label, ...issue });
    }
  }

  const skippedHoverChecks = [];
  for (const hover of hoverChecks) {
    if (hover.skipped === HIDDEN_BY_PREFERENCE) {
      skippedHoverChecks.push({ hover: hover.label, reason: hover.skipped });
      continue;
    }
    if (!hover.entered) failures.push({ code: "hover-not-entered", hover: hover.label });
    if (!hover.exited) failures.push({ code: "hover-not-exited", hover: hover.label });
    if (!hover.visible) failures.push({ code: "hover-not-visible", hover: hover.label });
    if (hover.persistentInlineBackground) {
      failures.push({ code: "persistent-hover-background", hover: hover.label });
    }
    for (const issue of hover.auxiliaryLayerIssues ?? []) {
      failures.push({ code: "auxiliary-layer", hover: hover.label, ...issue });
    }
    for (const overlap of hover.workspaceActionOverlaps ?? []) {
      failures.push({ code: "workspace-action-overlap", hover: hover.label, ...overlap });
    }
  }

  if (restoredPath !== originalPath) {
    failures.push({ code: "incomplete-restoration", originalPath, restoredPath });
  }
  if (
    originalSidebarScrollTop !== null &&
    restoredSidebarScrollTop !== originalSidebarScrollTop
  ) {
    failures.push({
      code: "incomplete-scroll-restoration",
      originalSidebarScrollTop,
      restoredSidebarScrollTop,
    });
  }
  for (const error of runtimeErrors) {
    failures.push({ code: "runtime-error", message: error });
  }

  return {
    failures,
    hoverCheckCount: hoverChecks.length,
    hoverChecks,
    originalPath,
    originalSidebarScrollTop,
    pageCount: pages.length,
    pages,
    pass: failures.length === 0,
    restoredPath,
    restoredSidebarScrollTop,
    schemaVersion: 1,
    skippedHoverChecks,
  };
}

export async function auditRendererStyles({
  coldInjectEachPage = false,
  expectedThemeId = null,
  includeDevelopmentTargets = false,
  injectionSource = null,
  openSession = openPaseoRendererSession,
  remoteDebuggingPort = 9224,
  wait = delay,
} = {}) {
  if (coldInjectEachPage && (!expectedThemeId || !injectionSource)) {
    throw new Error("Cold renderer audit requires a theme id and injection source");
  }
  const session = await openSession(remoteDebuggingPort, { includeDevelopmentTargets });
  const originalState = await session.evaluate(buildCaptureStateExpression());
  const pages = [];
  const hoverChecksByLabel = new Map();
  const runtimeErrors = [];
  let restoredState = null;

  const capturePage = async (page, details = {}) => {
    if (coldInjectEachPage) {
      const reset = await session.evaluate(buildStageBlackGoldResetSource());
      if (reset?.skinInstalled || reset?.overlayPresent || reset?.stylePresent) {
        throw new Error(`Cold injection reset was incomplete on ${page.label}`);
      }
      await session.evaluate(injectionSource);
      const verification = await session.evaluate(buildStageBlackGoldVerificationSource({
        expectedThemeId,
      }));
      if (!verification?.pass) {
        throw new Error(`Cold injection failed on ${page.label}: ${JSON.stringify(verification)}`);
      }
    }
    const snapshot = {
      ...await session.evaluate(buildRendererStylePageSnapshotExpression(page.label)),
      ...details,
    };
    pages.push(coldInjectEachPage
      ? { ...snapshot, coldInjectedThemeId: expectedThemeId }
      : snapshot);
  };

  try {
    await session.evaluate(buildInstallAuditStabilizerExpression());
    for (const page of RENDERER_STYLE_AUDIT_PAGE_PLAN) {
      if (page.kind === "application-setting") {
        await navigateToApplicationSetting(session, page, wait);
        await capturePage(page);
        if (!hoverChecksByLabel.has(SETTINGS_HOVER_LABEL)) {
          const hoverPlan = RENDERER_STYLE_AUDIT_HOVER_PLAN.find(
            ({ label }) => label === SETTINGS_HOVER_LABEL,
          );
          let hoverCheck = await performHoverCheck(session, hoverPlan, wait);
          if (!hoverCheck.entered || !hoverCheck.exited || !hoverCheck.visible) {
            await wait(INTERACTION_DELAY_MILLISECONDS * 2);
            hoverCheck = await performHoverCheck(session, hoverPlan, wait);
          }
          hoverChecksByLabel.set(hoverPlan.label, hoverCheck);
        }
      } else if (page.kind === "host-setting") {
        await navigateToHostSetting(session, page, wait);
        await capturePage(page);
      } else if (page.kind === "workspace") {
        await leaveSettings(session, wait);
        await capturePage(page);
        for (const hoverPlan of RENDERER_STYLE_AUDIT_HOVER_PLAN) {
          if (hoverPlan.label === SETTINGS_HOVER_LABEL) continue;
          hoverChecksByLabel.set(
            hoverPlan.label,
            await performHoverCheck(session, hoverPlan, wait),
          );
        }
        const failedHoverPlans = RENDERER_STYLE_AUDIT_HOVER_PLAN.filter((hoverPlan) => {
          if (hoverPlan.label === SETTINGS_HOVER_LABEL) return false;
          const result = hoverChecksByLabel.get(hoverPlan.label);
          if (result?.skipped === HIDDEN_BY_PREFERENCE) return false;
          return !result?.entered || !result?.exited || !result?.visible;
        });
        for (const hoverPlan of failedHoverPlans) {
          await wait(INTERACTION_DELAY_MILLISECONDS * 2);
          hoverChecksByLabel.set(
            hoverPlan.label,
            await performHoverCheck(session, hoverPlan, wait),
          );
        }
      } else if (page.kind === "utility") {
        const { entry } = await navigateToUtilityPage(session, page, wait);
        await capturePage(page, { navigationEntry: entry });
      }
    }
  } catch (error) {
    runtimeErrors.push(error.message);
  } finally {
    try {
      restoredState = await restoreOriginalState(session, originalState, wait);
    } catch (error) {
      runtimeErrors.push(`State restoration failed: ${error.message}`);
      restoredState = await session.evaluate(buildCaptureStateExpression()).catch(() => null);
    }
    if (coldInjectEachPage) {
      try {
        const activeTheme = await session.evaluate(
          "window.__PASEO_STAGE_BLACK_GOLD_SKIN__?.themeId ?? null",
        );
        if (activeTheme !== expectedThemeId) await session.evaluate(injectionSource);
      } catch (error) {
        runtimeErrors.push(`Cold audit skin restoration failed: ${error.message}`);
      }
    }
    await session.evaluate(buildRemoveAuditStabilizerExpression()).catch((error) => {
      runtimeErrors.push(`Audit stabilizer cleanup failed: ${error.message}`);
    });
    session.close();
  }

  const hoverChecks = RENDERER_STYLE_AUDIT_HOVER_PLAN
    .map(({ label }) => hoverChecksByLabel.get(label))
    .filter(Boolean);
  return buildRendererStyleAuditReport({
    hoverChecks,
    originalPath: originalState.path,
    originalSidebarScrollTop: originalState.sidebarScrollTop,
    pages,
    restoredPath: restoredState?.path ?? null,
    restoredSidebarScrollTop: restoredState?.sidebarScrollTop ?? null,
    runtimeErrors,
  });
}
