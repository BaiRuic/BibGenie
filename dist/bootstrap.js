/**
 * Most of this code is from Zotero team's official Make It Red example[1]
 * or the Zotero 7 documentation[2].
 * [1] https://github.com/zotero/make-it-red
 * [2] https://www.zotero.org/support/dev/zotero_7_for_developers
 */

var chromeHandle;

// Web APIs absent from Zotero's bootstrap Cu.Sandbox that host code and bundled
// libraries (pi-durable, pi-ai, MCP client, better-auth) expect on globalThis.
const MISSING_WINDOW_GLOBALS = [
  "DOMException",
  "StructuredCloneHolder",
  "AbortController",
  "AbortSignal",
  "MessageChannel",
  "ReadableStream",
  "WritableStream",
  "TransformStream",
  "TextDecoderStream",
  "TextEncoderStream",
  "CustomEvent",
  "Event",
  "FormData",
  "performance",
  "indexedDB",
];

const NOOP_CONSOLE = new Proxy({}, { get: () => () => {} });

function getHostWindow() {
  const win = Services.wm.getMostRecentWindow("navigator:browser");
  if (win && !win.closed) return win;
  try {
    const hidden = Services.appShell?.hiddenDOMWindow;
    if (hidden && !hidden.closed) return hidden;
  } catch (_) {
    // 宿主没有可用的隐藏窗口时，继续走无窗口的回退路径。
  }
  return null;
}

function createPluginContext(rootURI) {
  const ctx = Object.create(globalThis);
  ctx.rootURI = rootURI;
  ctx._globalThis = ctx;
  ctx.globalThis = ctx;
  ctx.self = ctx;

  if (typeof globalThis.console === "undefined") {
    Object.defineProperty(ctx, "console", {
      configurable: true,
      enumerable: true,
      get: () => getHostWindow()?.console || NOOP_CONSOLE,
    });
  }

  for (const name of MISSING_WINDOW_GLOBALS) {
    if (typeof globalThis[name] !== "undefined") continue;
    Object.defineProperty(ctx, name, {
      configurable: true,
      enumerable: true,
      get: () => getHostWindow()?.[name],
    });
  }

  if (typeof globalThis.queueMicrotask === "undefined") {
    ctx.queueMicrotask = (cb) => {
      const win = getHostWindow();
      if (win?.queueMicrotask) win.queueMicrotask(cb);
      else void Promise.resolve().then(cb);
    };
  }

  if (typeof globalThis.structuredClone === "undefined") {
    ctx.structuredClone = (value, options) => {
      if (
        options === undefined &&
        typeof ctx.StructuredCloneHolder === "function"
      ) {
        return new ctx.StructuredCloneHolder(
          "BibGenie Host structuredClone",
          null,
          value,
        ).deserialize(globalThis);
      }
      return getHostWindow().structuredClone(value, options);
    };
  }

  return ctx;
}

function install(data, reason) {}

async function startup({ id, version, resourceURI, rootURI }, reason) {
  var aomStartup = Components.classes[
    "@mozilla.org/addons/addon-manager-startup;1"
  ].getService(Components.interfaces.amIAddonManagerStartup);
  var manifestURI = Services.io.newURI(rootURI + "manifest.json");
  chromeHandle = aomStartup.registerChrome(manifestURI, [
    ["content", "bibgenie", rootURI + "content/"],
  ]);

  // 通过已注册的 chrome URL 加载主脚本：Firefox 153 拒绝从 XPI 的 jar:/file: URI
  // 直接 loadSubScript。传入 ignoreCache 避免插件重载/更新后命中同 URL 的脚本缓存。
  const mainScriptURL = "chrome://bibgenie/content/scripts/bibgenie.js";
  const pluginContext = createPluginContext(rootURI);
  if (typeof Services.scriptloader.loadSubScriptWithOptions === "function") {
    Services.scriptloader.loadSubScriptWithOptions(mainScriptURL, {
      target: pluginContext,
      ignoreCache: true,
    });
  } else {
    Services.scriptloader.loadSubScript(mainScriptURL, pluginContext);
  }
  await Zotero.BibGenie.hooks.onStartup();
}

async function onMainWindowLoad({ window }, reason) {
  await Zotero.BibGenie?.hooks.onMainWindowLoad(window);
}

async function onMainWindowUnload({ window }, reason) {
  await Zotero.BibGenie?.hooks.onMainWindowUnload(window);
}

async function onLibraryViewLoad({ window, libraryView }, reason) {
  await Zotero.BibGenie?.hooks.onLibraryViewLoad?.(
    window,
    libraryView,
  );
}

async function onLibraryViewUnload({ window, libraryView }, reason) {
  await Zotero.BibGenie?.hooks.onLibraryViewUnload?.(
    window,
    libraryView,
  );
}

async function shutdown({ id, version, resourceURI, rootURI }, reason) {
  if (reason === APP_SHUTDOWN) {
    try {
      await Zotero.BibGenie?.hooks.onAppShutdown?.();
    } catch (error) {
      try {
        Zotero.logError(error);
      } catch (_) {
        // 宿主退出时日志设施可能已关闭，不阻止退出。
      }
    }
    return;
  }

  try {
    await Zotero.BibGenie?.hooks.onShutdown();
  } finally {
    try {
      delete Zotero.BibGenie;
    } finally {
      if (chromeHandle) {
        const handle = chromeHandle;
        chromeHandle = null;
        handle.destruct();
      }
    }
  }
}

async function uninstall(data, reason) {}
