(function () {
  let websocket = null;
  let pluginUUID = null;
  let actionUUID = null;
  let actionSettings = {};
  let globalSettings = {};
  let onReadyCallback = null;
  let onPluginMessageCallback = null;
  let bannerEl = null;

  function send(payload) {
    if (websocket && websocket.readyState === WebSocket.OPEN) {
      websocket.send(JSON.stringify(payload));
    }
  }

  function ensureAccessibilityBanner() {
    if (bannerEl) return bannerEl;
    bannerEl = document.createElement("div");
    bannerEl.className = "a11y-banner hidden";
    bannerEl.innerHTML =
      "<strong>Accessibility Permission Needed</strong>" +
      "<span>Enable Stream Deck under System Settings → Privacy &amp; Security → Accessibility so Windows App sessions can be focused, moved, connected, or closed.</span>" +
      '<div class="a11y-actions">' +
      '<button type="button" class="sdpi-button" data-a11y="open">Open Accessibility Settings</button>' +
      '<button type="button" class="sdpi-button" data-a11y="recheck">Re-check</button>' +
      "</div>";

    bannerEl.querySelector('[data-a11y="open"]').addEventListener("click", () => {
      send({
        event: "sendToPlugin",
        action: actionUUID,
        context: pluginUUID,
        payload: { event: "openAccessibilitySettings" },
      });
    });

    bannerEl.querySelector('[data-a11y="recheck"]').addEventListener("click", () => {
      send({
        event: "sendToPlugin",
        action: actionUUID,
        context: pluginUUID,
        payload: { event: "checkAccessibility" },
      });
    });

    document.body.insertBefore(bannerEl, document.body.firstChild);
    return bannerEl;
  }

  function updateAccessibilityBanner(granted) {
    const el = ensureAccessibilityBanner();
    el.classList.toggle("hidden", Boolean(granted));
  }

  window.StreamDeckPI = {
    onReady(fn) {
      onReadyCallback = fn;
    },
    onPluginMessage(fn) {
      onPluginMessageCallback = fn;
    },
    getSettings() {
      return { ...actionSettings };
    },
    getGlobalSettings() {
      return { ...globalSettings };
    },
    setSettings(partial) {
      actionSettings = { ...actionSettings, ...partial };
      send({
        event: "setSettings",
        context: pluginUUID,
        payload: actionSettings,
      });
    },
    setGlobalSettings(partial) {
      globalSettings = { ...globalSettings, ...partial };
      send({
        event: "setGlobalSettings",
        context: pluginUUID,
        payload: globalSettings,
      });
    },
    sendToPlugin(payload) {
      send({
        event: "sendToPlugin",
        action: actionUUID,
        context: pluginUUID,
        payload,
      });
    },
  };

  window.connectElgatoStreamDeckSocket = function (
    inPort,
    inPluginUUID,
    inRegisterEvent,
    _inInfo,
    inActionInfo,
  ) {
    pluginUUID = inPluginUUID;

    try {
      const parsed = JSON.parse(inActionInfo || "{}");
      actionUUID = parsed?.action ?? null;
      actionSettings = parsed?.payload?.settings ?? {};
    } catch {
      actionUUID = null;
      actionSettings = {};
    }

    websocket = new WebSocket(`ws://127.0.0.1:${inPort}`);

    websocket.onopen = function () {
      send({
        event: inRegisterEvent,
        uuid: inPluginUUID,
      });
      send({
        event: "getGlobalSettings",
        context: inPluginUUID,
      });
      send({
        event: "sendToPlugin",
        action: actionUUID,
        context: inPluginUUID,
        payload: { event: "checkAccessibility" },
      });
      if (typeof onReadyCallback === "function") {
        onReadyCallback(actionSettings, globalSettings);
      }
    };

    websocket.onmessage = function (evt) {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.event === "didReceiveSettings") {
          actionSettings = msg.payload?.settings ?? {};
          if (typeof onReadyCallback === "function") {
            onReadyCallback(actionSettings, globalSettings);
          }
        } else if (msg.event === "didReceiveGlobalSettings") {
          globalSettings = msg.payload?.settings ?? {};
          if (typeof onReadyCallback === "function") {
            onReadyCallback(actionSettings, globalSettings);
          }
        } else if (msg.event === "sendToPropertyInspector") {
          const payload = msg.payload ?? {};
          if (payload.event === "accessibilityStatus") {
            updateAccessibilityBanner(payload.granted);
            return;
          }
          if (typeof onPluginMessageCallback === "function") {
            onPluginMessageCallback(payload);
          }
        }
      } catch {
      }
    };
  };
})();
