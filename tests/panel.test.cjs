const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const plain = (value) => JSON.parse(JSON.stringify(value));

// Simulated HA resources for UI assertions; production catalogues do not own these labels.
const nativeEnglish = (key, values = {}) =>
  ({
    "ui.notification_drawer.title": "Notifications",
    "ui.panel.lovelace.editor.card.statistic.period": "Period",
    "ui.panel.config.automation.caption": "Automations",
    "ui.common.refresh": "Refresh",
    "ui.panel.app.retry": "Retry",
    "ui.panel.config.devices.entities.sensor": "Sensors",
    "ui.panel.config.automation.editor.actions.type.if.then": "Then",
    "ui.panel.config.entities.picker.status.enabled": "Enabled",
    "ui.dialogs.entity_registry.editor.disabled_label": "Disabled",
    "ui.common.cancel": "Cancel",
    "ui.common.save": "Save",
    "ui.common.create": "Create",
    "ui.common.delete": "Delete",
    "ui.panel.config.automation.editor.actions.type.delay.description.full": `Delay ${values.duration}`,
  })[key] || "";

function setup() {
  const elements = {};
  const context = {
    console,
    Intl,
    window: {},
    document: { documentElement: { lang: "en-US" } },
    requestAnimationFrame(callback) {
      callback();
      return 1;
    },
    cancelAnimationFrame() {},
    CustomEvent: class {
      constructor(type, options) {
        this.type = type;
        Object.assign(this, options);
      }
    },
    HTMLElement: class {
      constructor() {
        this.isConnected = true;
      }
      attachShadow() {
        this.shadowRoot = { innerHTML: "", addEventListener() {} };
      }
      dispatchEvent(event) {
        this.lastEvent = event;
        return true;
      }
      toggleAttribute() {}
    },
    customElements: {
      get(name) {
        return elements[name];
      },
      define(name, constructor) {
        elements[name] = constructor;
      },
    },
  };
  const languages = [
    "da",
    "de",
    "en-US",
    "en-GB",
    "es",
    "fi",
    "fr",
    "hu",
    "nb",
    "nl",
    "pt",
    "sv",
  ];
  const translations = Object.fromEntries(
    languages.map((language) => [
      language,
      JSON.parse(
        fs.readFileSync(
          path.join(__dirname, `../src/localize/languages/${language}.json`),
          "utf8",
        ),
      ),
    ]),
  );
  const source = fs
    .readFileSync(
      path.join(__dirname, "../src/wiser-notifications-panel.js"),
      "utf8",
    )
    .replaceAll(
      "__WISER_NOTIFICATIONS_TRANSLATIONS__",
      JSON.stringify(translations),
    );
  vm.runInNewContext(source, context);
  return {
    Panel: elements["wiser-notifications-panel"],
    helpers: context.window.WiserNotificationsPanelTest,
    translations,
  };
}

test("registers the Wiser Notifications panel", () => {
  const { Panel } = setup();
  assert.equal(typeof Panel, "function");
  assert.equal(Panel.panelApiVersion, 1);
  assert.equal(typeof Panel.prototype._openEditor, "function");
});

test("uses an automation heading only for the automations category", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._hass = {
    locale: { language: "en-GB" },
    user: { is_admin: true },
    localize: nativeEnglish,
  };

  panel._category = "automations";
  panel._render();
  assert.match(
    panel.shadowRoot.innerHTML,
    /<h2>Automations<\/h2><p>Automations stored on your Wiser hub<\/p>/,
  );

  panel._category = "equipment";
  panel._render();
  assert.match(
    panel.shadowRoot.innerHTML,
    /<h2>Notifications<\/h2><p>Native alerts stored on your Wiser hub<\/p>/,
  );
});

test("routine Home Assistant updates do not rebuild an active form", () => {
  const { Panel } = setup();
  const panel = new Panel();
  const connection = {};
  let loads = 0;
  let renders = 0;
  panel._load = () => {
    loads += 1;
  };
  panel._renderSoon = () => {
    renders += 1;
  };

  panel.hass = {
    connection,
    locale: { language: "en-GB" },
    user: { is_admin: true },
  };
  panel.hass = {
    connection,
    locale: { language: "en-GB" },
    user: { is_admin: true },
    states: { changed: true },
  };

  assert.equal(loads, 1);
  assert.equal(renders, 0);

  panel.hass = {
    connection,
    locale: { language: "fr" },
    user: { is_admin: true },
  };
  assert.equal(renders, 1);
});

test("reloads the selected hub when the integration reports an update", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._hub = "Home";
  const loads = [];
  let callback;
  let unsubscribed = false;
  const connection = {
    async subscribeMessage(handler, message) {
      callback = handler;
      assert.deepEqual(plain(message), { type: "wiser_updated" });
      return () => {
        unsubscribed = true;
      };
    },
  };
  panel._hass = { connection };
  panel._load = (silent) => {
    loads.push(silent);
  };

  await panel._subscribeUpdates();
  callback({ hub: "Other" });
  assert.deepEqual(loads, []);
  callback({ hub: "Home" });
  assert.deepEqual(loads, [true]);

  panel.disconnectedCallback();
  assert.equal(unsubscribed, true);
});

test("notification defaults preserve configured zero values", () => {
  const { helpers } = setup();
  assert.deepEqual(
    {
      ...helpers.notificationDraft(
        { period_mins: 0, limit: 0, enabled: false },
        "under",
      ),
    },
    { configured: true, period_mins: 0, limit: 0, enabled: false },
  );
  assert.deepEqual(
    { ...helpers.notificationDraft(null, "over") },
    { configured: false, period_mins: 5, limit: 100, enabled: true },
  );
});

test("shows monitored equipment and equipment with configured notifications", () => {
  const { helpers } = setup();
  const equipment = [
    { equipment_id: 1, monitored: true, notifications: {} },
    {
      equipment_id: 2,
      monitored: false,
      notifications: { over: { enabled: true } },
    },
    { equipment_id: 3, monitored: false, notifications: {} },
  ];
  assert.deepEqual(
    Array.from(
      helpers.compatibleEquipment(equipment),
      (item) => item.equipment_id,
    ),
    [1, 2],
  );
});

test("always shows Automations and limits other tabs to categories reported by the hub", () => {
  const { helpers } = setup();
  const notifications = {
    equipment: [{ equipment_id: 1, monitored: true, notifications: {} }],
    smoke_alarms: [],
    sensors: [{ device_id: 2, enabled: true }],
    automations: [],
  };

  assert.deepEqual(Array.from(helpers.availableCategories(notifications)), [
    "equipment",
    "sensors",
    "automations",
  ]);
});

test("orders category tabs alphabetically using their translated labels", () => {
  const { helpers } = setup();
  const notifications = {
    equipment: [{ equipment_id: 1, monitored: true, notifications: {} }],
    smoke_alarms: [{}],
    sensors: [{}],
    automations: [{}],
  };

  assert.deepEqual(
    Array.from(
      helpers.localizedCategories(notifications, {
        language: "en-US",
        localize: nativeEnglish,
      }),
    ),
    ["automations", "equipment", "sensors", "smoke_alarms"],
  );
  assert.deepEqual(
    Array.from(
      helpers.localizedCategories(notifications, {
        language: "fr",
        localize: (key) =>
          ({
            "ui.panel.config.automation.caption": "Automatisations",
            "ui.panel.config.devices.entities.sensor": "Capteurs",
          })[key] || nativeEnglish(key),
      }),
    ),
    ["automations", "sensors", "smoke_alarms", "equipment"],
  );
});

test("orders devices from saved panel settings and appends new devices", () => {
  const { helpers } = setup();
  const items = [
    { equipment_id: 1, name: "One" },
    { equipment_id: 2, name: "Two" },
    { equipment_id: 3, name: "Three" },
  ];
  assert.deepEqual(
    Array.from(
      helpers.orderedItems("equipment", items, ["3", "1"]),
      (item) => item.equipment_id,
    ),
    [3, 1, 2],
  );
  assert.equal(helpers.deviceColumns(3), 3);
  assert.equal(helpers.deviceColumns(4), 4);
  assert.equal(helpers.deviceColumns(5), 2);
  assert.equal(helpers.deviceColumns(undefined, 1), 1);
  assert.equal(helpers.deviceColumns("invalid"), 2);
});

test("localizes supported languages and falls back to English", () => {
  const { helpers } = setup();
  assert.equal(helpers.languageFor({ locale: { language: "en-GB" } }), "en-GB");
  assert.equal(helpers.languageFor({ language: "fr-FR" }), "fr");
  assert.equal(helpers.languageFor({ language: "nb-NO" }), "nb");
  assert.equal(helpers.languageFor({ language: "no-NO" }), "nb");
  assert.equal(helpers.languageFor({ language: "pt-BR" }), "pt");
  assert.equal(
    helpers.localize("panel.title", {
      language: "de",
      localize: () => "Benachrichtigungen",
    }),
    "Benachrichtigungen",
  );
  assert.equal(
    helpers.localize("panel.title", {
      language: "es",
      localize: () => "Notificaciones",
    }),
    "Notificaciones",
  );
  assert.equal(
    helpers.localize("panel.title", {
      language: "it",
      localize: () => "Notifiche",
    }),
    "Notifiche",
  );
  assert.equal(helpers.localize("panel.title", { language: "it" }), "");
  assert.equal(
    helpers.localize("panel.subtitle", { language: "it" }),
    "Native alerts stored on your Wiser hub",
  );
});

test("keeps translation keys and placeholders aligned", () => {
  const { translations } = setup();
  const english = translations["en-US"];
  const placeholders = (value) =>
    [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
  for (const [language, translated] of Object.entries(translations)) {
    assert.deepEqual(
      Object.keys(translated).sort(),
      Object.keys(english).sort(),
      language,
    );
    for (const key of Object.keys(english)) {
      assert.deepEqual(
        placeholders(translated[key]),
        placeholders(english[key]),
        `${language}: ${key}`,
      );
    }
  }
});

test("loads native notifications from the selected hub", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  panel._hubs = ["Home"];
  panel._hass = {
    callWS: async (message) => {
      assert.deepEqual(plain(message), {
        type: "wiser/notifications",
        hub: "Home",
      });
      return {
        equipment: [
          {
            equipment_id: 1,
            monitored: true,
            notifications: { under: null, over: null },
          },
        ],
        smoke_alarms: [],
        sensors: [],
        automations: [],
      };
    },
  };
  await panel._load();
  assert.equal(panel._notifications.equipment.length, 1);
  assert.equal(panel._drafts.get("1:under").limit, 0);
  assert.equal(panel._drafts.get("1:over").limit, 100);
});

test("late loads and writes cannot replace the selected hub's notifications", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hubs = ["A", "B"];
  panel._hub = "A";
  const data = (name) => ({
    equipment: [],
    smoke_alarms: [],
    sensors: [],
    automations: [{ automation_id: 7, name }],
  });
  const pending = new Map();
  panel._hass = {
    user: { is_admin: true },
    callWS: (message) =>
      new Promise((resolve) =>
        pending.set(message.type + message.hub, resolve),
      ),
  };
  const loadA = panel._load();
  const deleteA = panel._deleteAutomation(7);
  panel._automationDeleteId = 7;
  panel._notificationDelete = { equipmentId: 7, type: "under" };
  panel._selectHub("B");

  assert.equal(panel._automationDeleteId, null);
  assert.equal(panel._notificationDelete, null);
  pending.get("wiser/notificationsB")(data("Hub B"));
  await Promise.resolve();
  pending.get("wiser/notificationsA")(data("Hub A"));
  pending.get("wiser/automation/deleteA")(data("Hub A after delete"));
  await Promise.all([loadA, deleteA]);

  assert.equal(panel._hub, "B");
  assert.equal(panel._notifications.automations[0].name, "Hub B");
  assert.equal(panel._loading, false);
});

test("silent updates preserve unsaved automation status changes", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  panel._hubs = ["Home"];
  panel._deviceDrafts.set("automations:12", {
    enabled: false,
    notification_enabled: true,
  });
  panel._originalDeviceDrafts.set("automations:12", {
    enabled: true,
    notification_enabled: false,
  });
  panel._hass = {
    callWS: async () => ({
      equipment: [],
      smoke_alarms: [],
      sensors: [],
      automations: [
        {
          automation_id: 12,
          enabled: true,
          notification_enabled: false,
        },
      ],
    }),
  };

  await panel._load(true);

  assert.deepEqual(plain(panel._deviceDrafts.get("automations:12")), {
    enabled: false,
    notification_enabled: true,
  });
  assert.deepEqual(plain(panel._originalDeviceDrafts.get("automations:12")), {
    enabled: true,
    notification_enabled: false,
  });
});

test("saves all three native notification settings together", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  panel._drafts.set("1:over", {
    configured: false,
    period_mins: 10,
    limit: 250,
    enabled: false,
  });
  let request;
  panel._hass = {
    user: { is_admin: true },
    callWS: async (message) => {
      request = message;
      return [
        {
          equipment_id: 1,
          monitored: true,
          notifications: {
            over: { period_mins: 10, limit: 250, enabled: false },
          },
        },
      ];
    },
  };
  const section = {
    dataset: { equipmentId: "1", notification: "over" },
    querySelectorAll: () => [{ reportValidity: () => true }],
  };
  await panel._save(section);
  assert.deepEqual(plain(request), {
    type: "wiser/power_notification/set",
    hub: "Home",
    equipment_id: 1,
    notification_type: "over",
    period_mins: 10,
    limit: 250,
    enabled: false,
  });
});

test("saves a supported device notification toggle", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  panel._deviceDrafts.set("sensors:8", { enabled: false });
  panel._originalDeviceDrafts.set("sensors:8", { enabled: true });
  let request;
  panel._hass = {
    user: { is_admin: true },
    callWS: async (message) => {
      request = message;
      return {
        equipment: [],
        smoke_alarms: [],
        sensors: [{ device_id: 8, enabled: false }],
        automations: [],
      };
    },
  };

  await panel._saveDevice(
    {
      dataset: { category: "sensors", deviceId: "8" },
    },
    "enabled",
  );

  assert.deepEqual(plain(request), {
    type: "wiser/device_notification/set",
    hub: "Home",
    category: "sensor",
    device_id: 8,
    enabled: false,
  });
  assert.equal(panel._deviceDrafts.get("sensors:8").enabled, false);
});

test("saves a writable automation enabled toggle", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  panel._deviceDrafts.set("automations:12", { enabled: false });
  panel._originalDeviceDrafts.set("automations:12", { enabled: true });
  let request;
  panel._hass = {
    user: { is_admin: true },
    callWS: async (message) => {
      request = message;
      return {
        equipment: [],
        smoke_alarms: [],
        sensors: [],
        automations: [
          {
            automation_id: 12,
            name: "Door left open",
            enabled: false,
            writable: true,
          },
        ],
      };
    },
  };

  await panel._saveDevice(
    {
      dataset: { category: "automations", deviceId: "12" },
    },
    "enabled",
  );

  assert.deepEqual(plain(request), {
    type: "wiser/automation/set_enabled",
    hub: "Home",
    automation_id: 12,
    enabled: false,
  });
  assert.equal(panel._deviceDrafts.get("automations:12").enabled, false);
});

test("saves a writable automation notification toggle", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  panel._deviceDrafts.set("automations:12", {
    enabled: true,
    notification_enabled: false,
  });
  panel._originalDeviceDrafts.set("automations:12", {
    enabled: true,
    notification_enabled: true,
  });
  let request;
  panel._hass = {
    user: { is_admin: true },
    callWS: async (message) => {
      request = message;
      return {
        equipment: [],
        smoke_alarms: [],
        sensors: [],
        automations: [
          {
            automation_id: 12,
            name: "Door left open",
            enabled: true,
            notification_enabled: false,
            writable: true,
            notification_writable: true,
          },
        ],
      };
    },
  };

  await panel._saveDevice(
    {
      dataset: { category: "automations", deviceId: "12" },
    },
    "notification_enabled",
  );

  assert.deepEqual(plain(request), {
    type: "wiser/automation/set_notification_enabled",
    hub: "Home",
    automation_id: 12,
    enabled: false,
  });
  assert.equal(
    panel._deviceDrafts.get("automations:12").notification_enabled,
    false,
  );
});

test("saving one automation option preserves the other unsaved option", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  panel._deviceDrafts.set("automations:12", {
    enabled: false,
    notification_enabled: false,
  });
  panel._originalDeviceDrafts.set("automations:12", {
    enabled: true,
    notification_enabled: true,
  });
  panel._hass = {
    user: { is_admin: true },
    callWS: async () => ({
      equipment: [],
      smoke_alarms: [],
      sensors: [],
      automations: [
        {
          automation_id: 12,
          enabled: false,
          notification_enabled: true,
        },
      ],
    }),
  };

  await panel._saveDevice(
    {
      dataset: { category: "automations", deviceId: "12" },
    },
    "enabled",
  );

  assert.equal(panel._deviceDrafts.get("automations:12").enabled, false);
  assert.equal(
    panel._deviceDrafts.get("automations:12").notification_enabled,
    false,
  );
  assert.equal(panel._isDeviceFieldDirty("automations:12", "enabled"), false);
  assert.equal(
    panel._isDeviceFieldDirty("automations:12", "notification_enabled"),
    true,
  );
});

test("deletes a Wiser automation", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  let request;
  panel._hass = {
    user: { is_admin: true },
    callWS: async (message) => {
      request = message;
      return { equipment: [], smoke_alarms: [], sensors: [], automations: [] };
    },
  };

  await panel._deleteAutomation(12);

  assert.deepEqual(plain(request), {
    type: "wiser/automation/delete",
    hub: "Home",
    automation_id: 12,
  });
  assert.equal(panel._notifications.automations.length, 0);
});

test("opens a native Home Assistant automation delete dialog", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._hass = { user: { is_admin: true } };
  const dialog = { open: false };
  panel.shadowRoot.querySelector = (selector) =>
    selector === "#automation-delete-dialog" ? dialog : null;

  panel._openAutomationDelete({ dataset: { deviceId: "12" } });

  assert.equal(panel._automationDeleteId, 12);
  assert.equal(dialog.open, true);
});

test("renders native Home Assistant automation delete actions", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._hass = { localize: nativeEnglish };
  panel._render();

  assert.match(
    panel.shadowRoot.innerHTML,
    /<ha-dialog id="automation-delete-dialog" width="medium">/,
  );
  assert.match(
    panel.shadowRoot.innerHTML,
    /class="delete-confirmation">Delete this Wiser automation\?/,
  );
  assert.match(panel.shadowRoot.innerHTML, /slot="footer"/);
  assert.match(
    panel.shadowRoot.innerHTML,
    /variant="danger" data-action="delete-automation-confirm">Delete/,
  );
});

test("keeps the automation delete dialog open across panel refreshes", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._automationDeleteId = 12;
  const dialog = {
    open: false,
    setAttribute() {},
    addEventListener() {},
    querySelector() {
      return null;
    },
  };
  panel.shadowRoot.querySelector = (selector) =>
    selector === "#automation-delete-dialog" ? dialog : null;

  panel._render();

  assert.equal(dialog.open, true);
  assert.equal(panel._automationDeleteId, 12);
});

test("renders writable automations with actionable status controls", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._hass = {
    localize: (key, values) =>
      ({
        "component.switch.entity_component._.state.on": "on",
        "component.switch.entity_component._.state.off": "off",
      })[key] || nativeEnglish(key, values),
  };
  panel._notifications = {
    equipment: [],
    smoke_alarms: [],
    sensors: [],
    automations: [
      {
        automation_id: 12,
        name: "Door left open",
        enabled: true,
        notification_enabled: false,
        writable: true,
        notification_writable: true,
        deletable: true,
        details: {
          trigger_mode: "All",
          triggers: [
            {
              Domain: "SmartPlug",
              Id: 1,
              TargetName: "Kitchen plug",
              Get: "TargetState",
              Comparator: "Equals",
              CompareTo: { StringValue: "On" },
            },
          ],
          actions: [
            { Wait: 1 },
            {
              Domain: "SmartPlug",
              Id: 1,
              TargetName: "Kitchen plug",
              Action: "RequestOutput",
              Value: "Off",
            },
          ],
          time_constraints: [],
        },
      },
    ],
  };
  panel._seedDrafts();

  const markup = panel._categoryContent("automations", true);

  assert.match(
    markup,
    /data-device-control data-category="automations" data-device-id="12"/,
  );
  assert.match(markup, /Enable or disable this automation\./);
  assert.match(
    markup,
    /data-action="toggle-enabled" data-field="enabled" aria-pressed="true"/,
  );
  assert.match(
    markup,
    /data-action="toggle-enabled" data-field="notification_enabled" aria-pressed="false"/,
  );
  assert.doesNotMatch(markup, /type="checkbox"/);
  assert.match(markup, /When all of these are true/);
  assert.match(markup, /Kitchen plug is on/);
  assert.match(markup, /Delay 1 min/);
  assert.match(markup, /Turn Kitchen plug off/);
  assert.doesNotMatch(markup, /data-action="save-device"/);
  assert.match(
    markup,
    /class="status status-action danger" data-action="delete-automation"/,
  );
  assert.match(
    markup,
    /class="heading-actions">[\s\S]*data-field="enabled"[\s\S]*data-action="delete-automation"/,
  );
  assert.match(
    markup,
    /<h3>Notifications<\/h3>[\s\S]*notification-toggle-only[\s\S]*data-field="notification_enabled"/,
  );
  assert.doesNotMatch(markup, /class="app-managed"/);
});

test("uses actionable status controls for every notification type", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._notifications = {
    equipment: [
      {
        equipment_id: 1,
        name: "Smart plug",
        monitored: true,
        notifications: { under: { period_mins: 5, limit: 10, enabled: true } },
      },
    ],
    smoke_alarms: [{ device_id: 2, name: "Smoke alarm", enabled: false }],
    sensors: [{ device_id: 3, name: "Window", enabled: true }],
    automations: [],
  };
  panel._seedDrafts();

  const equipment = panel._categoryContent("equipment", true);
  const smokeAlarm = panel._categoryContent("smoke_alarms", true);
  const sensor = panel._categoryContent("sensors", true);

  assert.match(
    equipment,
    /data-action="toggle-enabled" data-field="enabled" aria-pressed="true"/,
  );
  assert.match(
    smokeAlarm,
    /data-action="toggle-enabled" data-field="enabled" aria-pressed="false"/,
  );
  assert.match(
    sensor,
    /data-action="toggle-enabled" data-field="enabled" aria-pressed="true"/,
  );
  assert.doesNotMatch(`${equipment}${smokeAlarm}${sensor}`, /type="checkbox"/);
});

test("status controls route notification and device changes to immediate saves", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  const saves = [];
  panel._saveNotificationEnabled = async (section) => {
    saves.push(["notification", section]);
  };
  panel._saveDevice = async (section, field) => {
    saves.push(["device", section, field]);
  };
  panel._drafts.set("1:over", {
    configured: true,
    period_mins: 5,
    limit: 100,
    enabled: true,
  });
  panel._deviceDrafts.set("sensors:8", { enabled: false });
  const notificationSection = {
    dataset: { equipmentId: "1", notification: "over" },
  };
  const deviceSection = { dataset: { category: "sensors", deviceId: "8" } };

  await panel._toggleEnabled({
    disabled: false,
    dataset: { field: "enabled" },
    closest: (selector) =>
      selector === "[data-notification]" ? notificationSection : null,
  });
  await panel._toggleEnabled({
    disabled: false,
    dataset: { field: "enabled" },
    closest: (selector) =>
      selector === "[data-device-control]" ? deviceSection : null,
  });

  assert.equal(panel._drafts.get("1:over").enabled, false);
  assert.equal(panel._deviceDrafts.get("sensors:8").enabled, true);
  assert.deepEqual(saves, [
    ["notification", notificationSection],
    ["device", deviceSection, "enabled"],
  ]);
});

test("equipment status toggles preserve unsaved power values", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  panel._notifications = {
    equipment: [],
    smoke_alarms: [],
    sensors: [],
    automations: [],
  };
  panel._originalDrafts.set("1:over", {
    configured: true,
    period_mins: 5,
    limit: 100,
    enabled: true,
  });
  panel._drafts.set("1:over", {
    configured: true,
    period_mins: 7,
    limit: 200,
    enabled: true,
  });
  let request;
  panel._hass = {
    user: { is_admin: true },
    callWS: async (message) => {
      request = message;
      return [
        {
          equipment_id: 1,
          notifications: {
            under: null,
            over: { period_mins: 5, limit: 100, enabled: false },
          },
        },
      ];
    },
  };
  const section = { dataset: { equipmentId: "1", notification: "over" } };

  await panel._toggleEnabled({
    disabled: false,
    dataset: { field: "enabled" },
    closest: (selector) =>
      selector === "[data-notification]" ? section : null,
  });

  assert.deepEqual(plain(request), {
    type: "wiser/power_notification/set_enabled",
    hub: "Home",
    equipment_id: 1,
    notification_type: "over",
    enabled: false,
  });
  assert.deepEqual(plain(panel._drafts.get("1:over")), {
    configured: true,
    period_mins: 7,
    limit: 200,
    enabled: false,
  });
});

test("saving a power notification preserves drafts on other rows", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  const equipment = [1, 2].map((equipment_id) => ({
    equipment_id,
    notifications: { over: { period_mins: 5, limit: 100, enabled: true } },
  }));
  panel._notifications.equipment = equipment;
  panel._seedDrafts();
  panel._drafts.get("1:over").enabled = false;
  panel._drafts.get("2:over").limit = 275;
  panel._hass = {
    user: { is_admin: true },
    callWS: async () => [
      {
        ...equipment[0],
        notifications: {
          over: { ...equipment[0].notifications.over, enabled: false },
        },
      },
      equipment[1],
    ],
  };

  await panel._saveNotificationEnabled({
    dataset: { equipmentId: "1", notification: "over" },
  });

  assert.equal(panel._isDirty("1:over"), false);
  assert.equal(panel._drafts.get("2:over").limit, 275);
  assert.equal(panel._originalDrafts.get("2:over").limit, 100);
  assert.equal(panel._isDirty("2:over"), true);
});

test("same-hub writes finish in order and discard older refresh results", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  panel._hubs = ["Home"];
  const equipment = (first, second) =>
    [first, second].map((enabled, index) => ({
      equipment_id: index + 1,
      notifications: { over: { period_mins: 5, limit: 100, enabled } },
    }));
  panel._notifications.equipment = equipment(true, true);
  panel._seedDrafts();
  const pending = new Map();
  const calls = [];
  panel._hass = {
    user: { is_admin: true },
    callWS: (message) =>
      new Promise((resolve) => {
        const key =
          message.type === "wiser/notifications"
            ? "read"
            : message.equipment_id;
        calls.push(key);
        pending.set(key, resolve);
      }),
  };
  const refresh = panel._load(true);
  const toggle = (id) => {
    panel._drafts.get(`${id}:over`).enabled = false;
    return panel._saveNotificationEnabled({
      dataset: { equipmentId: String(id), notification: "over" },
    });
  };
  const first = toggle(1);
  const second = toggle(2);
  assert.deepEqual(calls, ["read", 1]);
  assert.equal(panel._busy.has("2:over"), true);

  pending.get(1)(equipment(false, true));
  await first;
  assert.deepEqual(calls, ["read", 1, 2]);
  pending.get(2)(equipment(false, false));
  await second;
  pending.get("read")({
    equipment: equipment(true, true),
    smoke_alarms: [],
    sensors: [],
    automations: [],
  });
  await refresh;

  assert.deepEqual(
    plain(
      panel._notifications.equipment.map(
        (item) => item.notifications.over.enabled,
      ),
    ),
    [false, false],
  );
  assert.equal(panel._isDirty("1:over"), false);
  assert.equal(panel._isDirty("2:over"), false);
});

test("failed immediate status updates restore the confirmed state", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  panel._hass = {
    user: { is_admin: true },
    callWS: async () => {
      throw new Error("failed");
    },
  };
  panel._originalDrafts.set("1:over", {
    configured: true,
    period_mins: 5,
    limit: 100,
    enabled: true,
  });
  panel._drafts.set("1:over", {
    configured: true,
    period_mins: 7,
    limit: 200,
    enabled: true,
  });
  panel._originalDeviceDrafts.set("sensors:8", { enabled: true });
  panel._deviceDrafts.set("sensors:8", { enabled: true });
  const notificationSection = {
    dataset: { equipmentId: "1", notification: "over" },
  };
  const deviceSection = { dataset: { category: "sensors", deviceId: "8" } };

  await panel._toggleEnabled({
    disabled: false,
    dataset: { field: "enabled" },
    closest: (selector) =>
      selector === "[data-notification]" ? notificationSection : null,
  });
  await panel._toggleEnabled({
    disabled: false,
    dataset: { field: "enabled" },
    closest: (selector) =>
      selector === "[data-device-control]" ? deviceSection : null,
  });

  assert.deepEqual(plain(panel._drafts.get("1:over")), {
    configured: true,
    period_mins: 7,
    limit: 200,
    enabled: true,
  });
  assert.equal(panel._deviceDrafts.get("sensors:8").enabled, true);
  assert.match(panel._error, /failed/);
});

test("formats Wiser automation waits as HHMM durations", () => {
  const { Panel } = setup();
  const panel = new Panel();
  const durations = [];
  panel._hass = {
    localize: nativeEnglish,
    formatEntityState: (state) => {
      assert.equal(state.attributes.device_class, "duration");
      assert.equal(state.attributes.unit_of_measurement, "min");
      durations.push(state.state);
      return `native ${state.state}`;
    },
  };
  assert.equal(panel._automationWait(1), "Delay native 1");
  assert.equal(panel._automationWait(100), "Delay native 60");
  assert.equal(panel._automationWait(103), "Delay native 63");
  assert.deepEqual(durations, ["1", "60", "63"]);
});

test("automation status controls save immediately without Save buttons", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  panel._notifications = {
    equipment: [],
    smoke_alarms: [],
    sensors: [],
    automations: [
      {
        automation_id: 12,
        name: "Test",
        enabled: true,
        notification_enabled: true,
        writable: true,
        notification_writable: true,
        deletable: true,
      },
    ],
  };
  panel._seedDrafts();
  const requests = [];
  panel._hass = {
    user: { is_admin: true },
    callWS: async (message) => {
      requests.push(message);
      return {
        equipment: [],
        smoke_alarms: [],
        sensors: [],
        automations: [
          {
            automation_id: 12,
            name: "Test",
            enabled: false,
            notification_enabled:
              message.type === "wiser/automation/set_notification_enabled"
                ? message.enabled
                : true,
            writable: true,
            notification_writable: true,
            deletable: true,
          },
        ],
      };
    },
  };
  const section = { dataset: { category: "automations", deviceId: "12" } };

  await panel._toggleEnabled({
    disabled: false,
    dataset: { field: "enabled" },
    closest: (selector) =>
      selector === "[data-device-control]" ? section : null,
  });
  await panel._toggleEnabled({
    disabled: false,
    dataset: { field: "notification_enabled" },
    closest: (selector) =>
      selector === "[data-device-control]" ? section : null,
  });
  const markup = panel._categoryContent("automations", true);

  assert.deepEqual(plain(requests), [
    {
      type: "wiser/automation/set_enabled",
      hub: "Home",
      automation_id: 12,
      enabled: false,
    },
    {
      type: "wiser/automation/set_notification_enabled",
      hub: "Home",
      automation_id: 12,
      enabled: false,
    },
  ]);
  assert.doesNotMatch(markup, /data-action="save-device"/);
  assert.match(markup, /data-action="delete-automation"/);
});

test("automation Delete remains in place while an enabled change is saving", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._notifications = {
    equipment: [],
    smoke_alarms: [],
    sensors: [],
    automations: [
      {
        automation_id: 12,
        name: "Test",
        enabled: true,
        notification_enabled: true,
        writable: true,
        notification_writable: true,
        deletable: true,
      },
    ],
  };
  panel._seedDrafts();
  panel._deviceDrafts.get("automations:12").enabled = false;
  panel._busy.add("automations:12");

  const markup = panel._categoryContent("automations", true);

  assert.match(markup, /data-action="delete-automation" disabled/);
  assert.doesNotMatch(markup, /data-action="delete-automation" hidden/);
});

test("keeps unsupported automation controls read-only", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._notifications = {
    equipment: [],
    smoke_alarms: [],
    sensors: [],
    automations: [
      {
        automation_id: 12,
        name: "Door left open",
        enabled: true,
        writable: false,
      },
    ],
  };

  const markup = panel._categoryContent("automations", true);

  assert.match(markup, /class="app-managed"/);
  assert.doesNotMatch(markup, /data-field="enabled"/);
});

test("saves notification layout settings through the shared panel API", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  panel._config = {
    panel_id: "notifications",
    card_configs: { Home: { existing_setting: true } },
  };
  panel._settingsOpen = true;
  panel._settingsDraft = {
    columns: 3,
    mobile_device_columns: 1,
    item_order: { equipment: ["2", "1"], sensors: ["8"] },
  };
  let request;
  panel._hass = {
    callWS: async (message) => {
      request = message;
    },
  };

  await panel._saveSettings();

  assert.deepEqual(plain(request), {
    type: "wiser/panel/configure",
    panel_id: "notifications",
    configs: {
      Home: {
        existing_setting: true,
        columns: 3,
        mobile_device_columns: 1,
        item_order: { equipment: ["2", "1"], sensors: ["8"] },
      },
    },
  });
  assert.equal(panel._config.card_configs.Home.columns, 3);
  assert.equal(panel._config.card_configs.Home.mobile_device_columns, 1);
  assert.equal(panel._settingsOpen, false);
});

test("defaults mobile layouts to one device per row", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  panel._hass = { user: { is_admin: true } };
  panel._config = {
    panel_id: "notifications",
    card_configs: { Home: { columns: 3 } },
  };
  panel._notifications = {
    equipment: [],
    smoke_alarms: [],
    sensors: [],
    automations: [],
  };

  panel._openSettings();

  assert.equal(panel._settingsDraft.columns, 3);
  assert.equal(panel._settingsDraft.mobile_device_columns, 1);
});

test("renders separate desktop and mobile device column classes", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._loading = false;
  panel._hub = "Home";
  panel._hubs = ["Home"];
  panel._hass = { user: { is_admin: true } };
  panel._config = {
    card_configs: { Home: { columns: 4, mobile_device_columns: 2 } },
  };
  panel._notifications = {
    equipment: [
      { equipment_id: 1, name: "Plug", monitored: true, notifications: {} },
    ],
    smoke_alarms: [],
    sensors: [],
    automations: [],
  };

  panel._render();

  assert.match(panel.shadowRoot.innerHTML, /columns-4 mobile-columns-2/);
});

test("uses the native Home Assistant form for desktop and mobile device columns", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._notifications = {
    equipment: [
      { equipment_id: 1, name: "Plug", monitored: true, notifications: {} },
    ],
    smoke_alarms: [],
    sensors: [],
    automations: [],
  };
  panel._settingsDraft = {
    columns: 2,
    mobile_device_columns: 1,
    item_order: { equipment: ["1"] },
  };

  const markup = panel._settingsMarkup();

  assert.match(markup, /<ha-form class="column-setting"><\/ha-form>/);
  assert.doesNotMatch(markup, /<ha-selector/);
  assert.doesNotMatch(markup, /<select/);
});

test("uses tabs to configure one notification category at a time", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._settingsCategory = "equipment";
  panel._notifications = {
    equipment: [
      { equipment_id: 1, name: "Plug", monitored: true, notifications: {} },
    ],
    smoke_alarms: [],
    sensors: [{ device_id: 8, name: "Sensor" }],
    automations: [],
  };
  panel._settingsDraft = {
    columns: 2,
    item_order: { equipment: ["1"], sensors: ["8"] },
  };

  const equipmentMarkup = panel._settingsMarkup();
  assert.match(
    equipmentMarkup,
    /class="settings-category-tabs" role="tablist"/,
  );
  assert.match(
    equipmentMarkup,
    /data-category="equipment" role="tab" aria-selected="true"/,
  );
  assert.match(
    equipmentMarkup,
    /data-category="sensors" role="tab" aria-selected="false"/,
  );
  assert.match(equipmentMarkup, />Plug<\/span>/);
  assert.doesNotMatch(equipmentMarkup, />Sensor<\/span>/);

  panel._settingsCategory = "sensors";
  const sensorMarkup = panel._settingsMarkup();
  assert.match(
    sensorMarkup,
    /data-category="sensors" role="tab" aria-selected="true"/,
  );
  assert.match(sensorMarkup, />Sensor<\/span>/);
  assert.doesNotMatch(sensorMarkup, />Plug<\/span>/);
});

test("switches settings tabs without rerendering or closing the dialog", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._settingsOpen = true;
  panel._settingsCategory = "smoke_alarms";
  panel._notifications = {
    equipment: [
      { equipment_id: 1, name: "Plug", monitored: true, notifications: {} },
    ],
    smoke_alarms: [{ device_id: 7, name: "Smoke alarm" }],
    sensors: [],
    automations: [],
  };
  panel._settingsDraft = {
    columns: 2,
    item_order: { equipment: ["1"], smoke_alarms: ["7"] },
  };
  let renders = 0;
  panel._renderSoon = () => {
    renders += 1;
  };
  const tabs = ["equipment", "smoke_alarms"].map((category) => ({
    dataset: { category },
    selected: null,
    setAttribute(name, value) {
      if (name === "aria-selected") this.selected = value;
    },
  }));
  const orderSection = { innerHTML: "" };
  panel.shadowRoot.querySelector = (selector) =>
    selector === "#settings-dialog"
      ? {
          querySelectorAll: () => tabs,
          querySelector: () => orderSection,
        }
      : null;

  panel._selectSettingsCategory("equipment");

  assert.equal(panel._settingsOpen, true);
  assert.equal(panel._settingsCategory, "equipment");
  assert.equal(renders, 0);
  assert.equal(tabs[0].selected, "true");
  assert.equal(tabs[1].selected, "false");
  assert.match(orderSection.innerHTML, />Plug<\/span>/);
});

test("shows panel version information in settings", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._notifications = {
    equipment: [],
    smoke_alarms: [],
    sensors: [],
    automations: [],
  };
  panel._settingsDraft = { columns: 2, item_order: {} };

  assert.match(
    panel._settingsMarkup(),
    /id="settings-actions" slot="footer">\s*<span class="editor-version">Wiser Notifications Panel · __WISER_NOTIFICATIONS_PANEL_VERSION__<\/span>/,
  );
});

test("tracks changed settings and keeps unchanged saves disabled", () => {
  const { Panel } = setup();
  const panel = new Panel();
  const original = {
    configured: true,
    period_mins: 5,
    limit: 100,
    enabled: true,
  };
  panel._drafts.set("1:over", { ...original });
  panel._originalDrafts.set("1:over", { ...original });

  assert.equal(panel._isDirty("1:over"), false);
  panel._drafts.get("1:over").limit = 250;
  assert.equal(panel._isDirty("1:over"), true);
  panel._drafts.get("1:over").limit = 100;
  assert.equal(panel._isDirty("1:over"), false);
});

test("changing an existing power value makes Save actionable", () => {
  const { Panel } = setup();
  const panel = new Panel();
  const original = {
    configured: true,
    period_mins: 5,
    limit: 100,
    enabled: true,
  };
  panel._drafts.set("1:over", { ...original });
  panel._originalDrafts.set("1:over", { ...original });
  let disabled = true;
  let hidden = true;
  const save = {
    toggleAttribute: (name, value) => {
      if (name === "disabled") disabled = value;
    },
  };
  const footer = {
    toggleAttribute: (name, value) => {
      if (name === "hidden") hidden = value;
    },
  };
  const section = {
    dataset: { equipmentId: "1", notification: "over" },
    querySelector: (selector) => (selector.includes("save") ? save : footer),
  };
  const input = {
    dataset: { field: "limit" },
    value: "250",
    closest: (selector) => (selector === "[data-field]" ? input : section),
  };

  panel._input({ type: "change", target: input });

  assert.equal(panel._drafts.get("1:over").limit, 250);
  assert.equal(panel._isDirty("1:over"), true);
  assert.equal(disabled, false);
  assert.equal(hidden, false);
});

test("configured notifications use a destructive delete button", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._hass = { user: { is_admin: true } };
  const draft = { configured: true, period_mins: 5, limit: 100, enabled: true };
  panel._drafts.set("1:over", { ...draft });
  panel._originalDrafts.set("1:over", { ...draft });

  const markup = panel._notification({ equipment_id: 1 }, "over", true);

  assert.match(markup, /data-action="delete"/);
  assert.match(
    markup,
    /class="notification-heading-actions">[\s\S]*data-field="enabled"[\s\S]*class="status status-action danger" data-action="delete"/,
  );
  assert.match(markup, /class="notification-footer" hidden/);
  assert.doesNotMatch(
    markup,
    /<ha-button variant="danger" data-action="delete"/,
  );
});

test("opens a native Home Assistant equipment notification delete dialog", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._hass = { user: { is_admin: true } };
  const dialog = { open: false };
  panel.shadowRoot.querySelector = (selector) =>
    selector === "#notification-delete-dialog" ? dialog : null;

  panel._openNotificationDelete({
    dataset: { equipmentId: "1", notification: "over" },
  });

  assert.deepEqual(plain(panel._notificationDelete), {
    equipmentId: 1,
    type: "over",
  });
  assert.equal(dialog.open, true);
});

test("renders native Home Assistant equipment notification delete actions", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._hass = { localize: nativeEnglish };
  panel._render();

  assert.match(
    panel.shadowRoot.innerHTML,
    /<ha-dialog id="notification-delete-dialog" width="medium">/,
  );
  assert.match(
    panel.shadowRoot.innerHTML,
    /class="delete-confirmation">Delete this native Wiser notification\?/,
  );
  assert.match(
    panel.shadowRoot.innerHTML,
    /variant="danger" data-action="delete-notification-confirm">Delete/,
  );
});

test("keeps the equipment notification delete dialog open across refreshes", () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._notificationDelete = { equipmentId: 1, type: "under" };
  const dialog = {
    open: false,
    setAttribute() {},
    addEventListener() {},
    querySelector() {
      return null;
    },
  };
  panel.shadowRoot.querySelector = (selector) =>
    selector === "#notification-delete-dialog" ? dialog : null;

  panel._render();

  assert.equal(dialog.open, true);
  assert.deepEqual(plain(panel._notificationDelete), {
    equipmentId: 1,
    type: "under",
  });
});

test("deletes the selected native notification", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  panel._hub = "Home";
  let request;
  panel._hass = {
    user: { is_admin: true },
    callWS: async (message) => {
      request = message;
      return [];
    },
  };
  await panel._deleteNotification(1, "under");
  assert.deepEqual(plain(request), {
    type: "wiser/power_notification/delete",
    hub: "Home",
    equipment_id: 1,
    notification_type: "under",
  });
});

test("no-hub failures use HA's unavailable translation in every supported language", async () => {
  const { Panel, translations } = setup();
  for (const language of Object.keys(translations)) {
    const panel = new Panel();
    panel._renderSoon = () => {};
    panel._hass = {
      locale: { language },
      callWS: async () => [],
      localize: (key) => {
        assert.equal(key, "state.default.unavailable");
        return `${language}: unavailable`;
      },
    };
    await panel._load();
    assert.equal(
      panel._error,
      translations[language]["panel.load_error"].replace(
        "{error}",
        `${language}: unavailable`,
      ),
    );
    assert.equal(panel._loading, false);
    assert.ok(!panel._error.includes("No Wiser hub is available"));
  }
});

test("unnamed automations reuse the native HA label in both card types in every language", () => {
  const { Panel, translations } = setup();
  const key = "ui.panel.config.blueprint.overview.types.automation";
  for (const language of Object.keys(translations)) {
    const panel = new Panel();
    const calls = [];
    panel._hass = {
      locale: { language },
      localize: (requested) => {
        if (requested !== key) return nativeEnglish(requested);
        calls.push(requested);
        return `${language}: native automation`;
      },
    };
    for (const name of [undefined, null, ""]) {
      const automation = { automation_id: 0, name, enabled: true };
      for (const markup of [
        panel._automationCard(automation),
        panel._deviceCard(automation, "automations", false),
      ]) {
        assert.ok(markup.includes(`<h2>${language}: native automation 0</h2>`));
        assert.ok(!markup.includes("<h2>Automation 0</h2>"));
      }
      assert.equal(automation.name, name);
    }
    const before = calls.length;
    const named = {
      automation_id: 1000,
      name: "My Automation <1000>",
      enabled: true,
    };
    assert.ok(
      panel
        ._automationCard(named)
        .includes("<h2>My Automation &lt;1000&gt;</h2>"),
    );
    assert.ok(
      panel
        ._deviceCard(named, "automations", false)
        .includes("<h2>My Automation &lt;1000&gt;</h2>"),
    );
    assert.equal(calls.length, before);
    for (const localize of [undefined, () => "", () => key]) {
      panel._hass.localize = localize;
      assert.equal(panel._automationName({ automation_id: 1000 }), "1000");
    }
  }
});

test("automation state summaries use native HA switch translations in every language", async () => {
  const { Panel, translations } = setup();
  for (const language of Object.keys(translations)) {
    assert.ok(!Object.hasOwn(translations[language], "automation.state_on"));
    assert.ok(!Object.hasOwn(translations[language], "automation.state_off"));
    const panel = new Panel();
    let loads = 0,
      renders = 0;
    const native = (key) =>
      ({
        "component.switch.entity_component._.state.on": `${language}: native on`,
        "component.switch.entity_component._.state.off": `${language}: native off`,
      })[key] || "";
    panel._renderSoon = () => {
      renders++;
    };
    panel._hass = {
      locale: { language },
      connection: {},
      localize: (key) => key,
      loadBackendTranslation: async (category, integrations) => {
        assert.equal(category, "entity_component");
        assert.deepEqual(Array.from(integrations), ["switch"]);
        loads++;
        return native;
      },
    };
    await panel._ensureStateTranslations();
    await panel._ensureStateTranslations();
    assert.equal(loads, 1);
    assert.equal(renders, 1);
    for (const [raw, value] of [
      ["On", "on"],
      ["on", "on"],
      ["OFF", "off"],
      [{ StringValue: "Off" }, "off"],
    ]) {
      assert.equal(panel._automationState(raw), `${language}: native ${value}`);
    }
    const trigger = {
      Get: "TargetState",
      Comparator: "Equals",
      TargetName: "Kitchen",
      CompareTo: { StringValue: "On" },
    };
    const action = {
      Action: "RequestOutput",
      TargetName: "Kitchen",
      Value: "Off",
    };
    assert.ok(
      panel
        ._automationDetailItem(trigger, "trigger")
        .includes(`${language}: native on`),
    );
    assert.ok(
      panel
        ._automationDetailItem(action, "action")
        .includes(`${language}: native off`),
    );
    assert.equal(trigger.CompareTo.StringValue, "On");
    assert.equal(action.Value, "Off");
    assert.equal(panel._automationState("ManualOverride"), "Manual Override");
    panel._hass.localize = native;
    assert.equal(panel._automationState("On"), `${language}: native on`);
    panel._hass.connection = {};
    await panel._ensureStateTranslations();
    assert.equal(loads, 2);
  }
});

test("native switch state loading retries failures and ignores an older language response", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  let attempts = 0;
  panel._renderSoon = () => {};
  panel._hass = {
    locale: { language: "fr" },
    localize: () => "",
    loadBackendTranslation: async () => {
      if (++attempts === 1)
        throw new Error("Temporary translation load failure");
      return (key) => (key.endsWith(".on") ? "FR native on" : "");
    },
  };
  await panel._ensureStateTranslations();
  assert.equal(panel._automationState("On"), "On");
  await panel._ensureStateTranslations();
  assert.equal(attempts, 2);
  assert.equal(panel._automationState("On"), "FR native on");
  let finishFrench;
  panel._hass = {
    locale: { language: "fr" },
    connection: {},
    loadBackendTranslation: () =>
      new Promise((resolve) => {
        finishFrench = resolve;
      }),
  };
  const french = panel._ensureStateTranslations();
  await Promise.resolve();
  panel._hass = {
    locale: { language: "de" },
    loadBackendTranslation: async () => () => "DE native state",
  };
  await panel._ensureStateTranslations();
  finishFrench(() => "FR stale state");
  await french;
  assert.equal(panel._automationState("On"), "DE native state");
  panel._hass = { locale: { language: "fi" } };
  assert.equal(panel._automationState("On"), "On");
  assert.equal(panel._automationState(null), "");
});

test("automation ordering labels reuse the native name helper in every language", () => {
  const { Panel, translations } = setup();
  for (const language of Object.keys(translations)) {
    const panel = new Panel();
    panel._hass = {
      locale: { language },
      localize: (key) => {
        if (key !== "ui.panel.config.blueprint.overview.types.automation")
          return nativeEnglish(key);
        return `${language}: native automation`;
      },
    };
    const items = [
      { automation_id: 0, name: null },
      { automation_id: 1234, name: "User Automation <1234>" },
    ];
    panel._notifications.automations = items;
    panel._settingsDraft = { item_order: { automations: ["1234", "0"] } };
    const original = JSON.stringify(items);
    assert.equal(
      panel._itemName("automations", items[0]),
      panel._automationName(items[0]),
    );
    const markup = panel._settingsOrderMarkup("automations");
    assert.ok(markup.includes(`<span>${language}: native automation 0</span>`));
    assert.ok(markup.includes("<span>User Automation &lt;1234&gt;</span>"));
    assert.ok(
      markup.indexOf('data-item-id="1234"') <
        markup.indexOf('data-item-id="0"'),
    );
    assert.equal(JSON.stringify(items), original);
    assert.deepEqual(Array.from(panel._settingsDraft.item_order.automations), [
      "1234",
      "0",
    ]);
  }
});

test("unnamed equipment and devices share native HA fallbacks in lists and cards in every language", () => {
  const { Panel, translations } = setup();
  for (const language of Object.keys(translations)) {
    const panel = new Panel();
    const calls = [];
    panel._hass = {
      locale: { language },
      localize: (key) => {
        if (key !== "ui.panel.config.devices.type.device_heading")
          return nativeEnglish(key);
        calls.push(key);
        return `${language}: native device`;
      },
    };
    for (const category of ["equipment", "sensors", "smoke_alarms"]) {
      const item =
        category === "equipment"
          ? { equipment_id: 0, notifications: {}, monitored: true }
          : { device_id: 0 };
      const original = JSON.stringify(item);
      panel._notifications[category] = [item];
      panel._settingsDraft = { item_order: { [category]: ["0"] } };
      const expected = `${language}: native device 0`;
      assert.equal(panel._itemName(category, item), expected);
      assert.ok(
        panel
          ._settingsOrderMarkup(category)
          .includes(`<span>${expected}</span>`),
      );
      const markup =
        category === "equipment"
          ? panel._equipmentCard(item, false)
          : panel._deviceCard(item, category, false);
      assert.ok(markup.includes(`<h2>${expected}</h2>`));
      assert.ok(!markup.includes("undefined 0"));
      assert.equal(JSON.stringify(item), original);
      const before = calls.length;
      assert.equal(
        panel._itemName(category, { ...item, name: "User Equipment <1000>" }),
        "User Equipment <1000>",
      );
      assert.equal(
        panel._itemName(category, { ...item, device_type: "EVSE" }),
        "EVSE 0",
      );
      assert.equal(calls.length, before);
    }
    for (const localize of [undefined, () => "", (key) => key]) {
      panel._hass.localize = localize;
      assert.equal(
        panel._itemName("equipment", { equipment_id: 1000 }),
        "1000",
      );
      assert.equal(panel._itemName("sensors", { device_id: 1000 }), "1000");
    }
  }
});

test("generic notification labels use HA resources with no catalogue duplicates in every language", () => {
  const { helpers, translations } = setup();
  const keys = {
    "panel.title": "ui.notification_drawer.title",
    "panel.automations_title": "ui.panel.config.automation.caption",
    "panel.refresh": "ui.common.refresh",
    "panel.retry": "ui.panel.app.retry",
    "category.sensors": "ui.panel.config.devices.entities.sensor",
    "category.automations": "ui.panel.config.automation.caption",
    "automation.notification_title": "ui.notification_drawer.title",
    "automation.then": "ui.panel.config.automation.editor.actions.type.if.then",
    "notification.enabled": "ui.panel.config.entities.picker.status.enabled",
    "notification.disabled": "ui.dialogs.entity_registry.editor.disabled_label",
    "action.cancel": "ui.common.cancel",
    "action.save": "ui.common.save",
    "action.create": "ui.common.create",
    "action.delete": "ui.common.delete",
  };
  for (const [language, catalogue] of Object.entries(translations)) {
    for (const [key, nativeKey] of Object.entries(keys)) {
      assert.ok(!Object.hasOwn(catalogue, key));
      const hass = {
        locale: { language },
        localize: (requested) => {
          assert.equal(requested, nativeKey);
          return `${language}: native ${key}`;
        },
      };
      assert.equal(helpers.localize(key, hass), `${language}: native ${key}`);
      assert.equal(
        helpers.localize(key, {
          locale: { language },
          localize: (requested) => requested,
        }),
        "",
      );
    }
    for (const key of [
      "automation.wait_minutes",
      "automation.wait_hours",
      "automation.wait_hours_minutes",
    ]) {
      assert.ok(!Object.hasOwn(catalogue, key));
    }
  }
});

test("automation waits preserve HHMM and use native HA duration and action descriptions in every language", () => {
  const { Panel, translations } = setup();
  const cases = [
    [0, 0],
    [1, 1],
    [59, 59],
    [100, 60],
    [103, 63],
    [110, 70],
    [1234, 754],
    [9959, 5999],
    ["103", 63],
    [-1, 0],
  ];
  for (const language of Object.keys(translations)) {
    for (const numberFormat of [
      "language",
      "decimal_comma",
      "decimal_dot",
      "space_comma",
      "none",
    ]) {
      const panel = new Panel();
      const formatted = [];
      panel._hass = {
        locale: { language, number_format: numberFormat },
        formatEntityState: (state) => {
          assert.equal(state.attributes.device_class, "duration");
          assert.equal(state.attributes.unit_of_measurement, "min");
          formatted.push(Number(state.state));
          return `${language}: native duration ${state.state}`;
        },
        localize: (key, values) => {
          assert.equal(
            key,
            "ui.panel.config.automation.editor.actions.type.delay.description.full",
          );
          return `${language}: native delay ${values.duration}`;
        },
      };
      for (const [raw, minutes] of cases) {
        const action = { Wait: raw };
        const original = JSON.stringify(action);
        assert.equal(
          panel._automationDetailItem(action, "action"),
          `${language}: native delay ${language}: native duration ${minutes}`,
        );
        assert.equal(formatted.at(-1), minutes);
        assert.equal(JSON.stringify(action), original);
      }
      delete panel._hass.formatEntityState;
      const expected = new Intl.NumberFormat(language, {
        style: "unit",
        unit: "minute",
        unitDisplay: "short",
        maximumFractionDigits: 0,
      }).format(63);
      assert.equal(
        panel._automationWait(103),
        `${language}: native delay ${expected}`,
      );
    }
  }
});

test("native configuration labels load once per language and retry configuration-load failures", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  const calls = [];
  let ready = false,
    fail = true;
  panel._hass = {
    locale: { language: "fr" },
    connection: {},
    localize: (key) => (ready ? `native:${key}` : ""),
    loadFragmentTranslation: async (fragment) => {
      calls.push(["fragment", fragment]);
      assert.ok(["config", "lovelace"].includes(fragment));
      if (fail) {
        fail = false;
        throw new Error("English translation loading diagnostic");
      }
      ready = true;
    },
    loadBackendTranslation: async (category, integrations) => {
      calls.push(["backend", category, ...integrations]);
      return () => "";
    },
  };
  await panel._ensureStateTranslations();
  assert.equal(panel._t("category.sensors"), "");
  await panel._ensureStateTranslations();
  assert.equal(
    panel._t("category.sensors"),
    "native:ui.panel.config.devices.entities.sensor",
  );
  await panel._ensureStateTranslations();
  assert.deepEqual(calls, [
    ["fragment", "config"],
    ["fragment", "config"],
    ["fragment", "lovelace"],
    ["backend", "entity_component", "switch"],
  ]);
});

test("power and minute suffixes use technical/native units without maintained translations in every language", () => {
  const { Panel, translations } = setup();
  for (const [language, catalogue] of Object.entries(translations)) {
    assert.ok(!Object.hasOwn(catalogue, "notification.watts"));
    assert.ok(!Object.hasOwn(catalogue, "notification.minutes"));
    const panel = new Panel();
    panel._hass = { locale: { language }, localize: nativeEnglish };
    const expected = (value) =>
      new Intl.NumberFormat(language, {
        style: "unit",
        unit: "minute",
        unitDisplay: "long",
      })
        .formatToParts(value)
        .find((part) => part.type === "unit").value;
    for (const minutes of [0, 1, 2, 5, 1000]) {
      panel._drafts.set("1:over", {
        configured: false,
        period_mins: minutes,
        limit: 250,
        enabled: true,
      });
      const markup = panel._notification(
        { equipment_id: 1, notifications: {} },
        "over",
        false,
      );
      assert.ok(markup.includes("<span>W</span>"));
      assert.ok(
        markup.includes(`<span data-unit="minute">${expected(minutes)}</span>`),
      );
      assert.ok(markup.includes(`value="${minutes}"`));
      assert.equal(panel._drafts.get("1:over").period_mins, minutes);
    }
    const unit = { textContent: "" };
    const section = {
      dataset: { equipmentId: "1", notification: "over" },
      querySelector: (selector) =>
        selector === '[data-unit="minute"]' ? unit : undefined,
    };
    const input = {
      dataset: { field: "period_mins" },
      value: "1",
      closest: () => section,
    };
    panel._input({ target: { closest: () => input } });
    assert.equal(unit.textContent, expected(1));
    assert.equal(panel._drafts.get("1:over").period_mins, 1);
    assert.equal(panel._drafts.get("1:over").limit, 250);
  }
});

test("native sidebar labels are available before and after configuration loading in every language", async () => {
  const { Panel, translations } = setup();
  for (const [language, catalogue] of Object.entries(translations)) {
    assert.ok(!Object.hasOwn(catalogue, "panel.menu"));
    const panel = new Panel();
    panel._renderSoon = () => {};
    const calls = [];
    const native = (key, values) =>
      key === "ui.sidebar.sidebar_toggle"
        ? `${language}: native sidebar`
        : nativeEnglish(key, values);
    panel._hass = {
      locale: { language },
      connection: {},
      localize: native,
      loadFragmentTranslation: async (fragment) => {
        calls.push(["fragment", fragment]);
      },
      loadBackendTranslation: async (category, domains) => {
        calls.push([category, ...domains]);
        return native;
      },
    };
    assert.equal(panel._t("panel.menu"), `${language}: native sidebar`);
    panel._render();
    assert.ok(
      panel.shadowRoot.innerHTML.includes(
        `aria-label="${language}: native sidebar"`,
      ),
    );
    await panel._ensureStateTranslations();
    panel._render();
    assert.ok(
      panel.shadowRoot.innerHTML.includes(
        `aria-label="${language}: native sidebar"`,
      ),
    );
    assert.deepEqual(calls, [
      ["fragment", "config"],
      ["fragment", "lovelace"],
      ["entity_component", "switch"],
    ]);
  }
});

test("cold configuration labels retain returned UI and switch translations in every language", async () => {
  const { Panel, translations } = setup();
  for (const language of Object.keys(translations)) {
    const panel = new Panel();
    panel._renderSoon = () => {};
    let loads = 0;
    const ui = (key, values) =>
      ({
        "ui.panel.config.devices.entities.sensor": `${language}: sensors`,
        "ui.panel.config.automation.caption": `${language}: automations`,
        "ui.panel.lovelace.editor.card.statistic.period": `${language}: period`,
        "ui.panel.config.automation.editor.actions.type.delay.description.full": `${language}: delay ${values?.duration}`,
      })[key];
    const states = (key) =>
      key === "component.switch.entity_component._.state.on"
        ? `${language}: on`
        : undefined;
    panel._hass = {
      connection: {},
      locale: { language },
      localize: () => "",
      loadFragmentTranslation: async (fragment) => {
        loads++;
        return (key, values) =>
          key.startsWith(`ui.panel.${fragment}.`) ? ui(key, values) : undefined;
      },
      loadBackendTranslation: async () => {
        loads++;
        return states;
      },
    };
    assert.equal(panel._t("category.sensors"), "");
    await panel._ensureStateTranslations();
    assert.equal(panel._t("category.sensors"), `${language}: sensors`);
    assert.equal(panel._t("category.automations"), `${language}: automations`);
    assert.equal(
      Object.hasOwn(translations[language], "notification.period"),
      false,
    );
    assert.equal(panel._t("notification.period"), `${language}: period`);
    assert.equal(
      panel._t("automation.wait", { duration: "15 min" }),
      `${language}: delay 15 min`,
    );
    assert.equal(panel._automationState("On"), `${language}: on`);
    panel._hass = { ...panel._hass, states: {} };
    await panel._ensureStateTranslations();
    assert.equal(loads, 3);
    assert.equal(panel._t("category.sensors"), `${language}: sensors`);
    panel._hass = { ...panel._hass, connection: {} };
    assert.equal(panel._t("category.sensors"), "");
    await panel._ensureStateTranslations();
    assert.equal(loads, 6);
    assert.equal(panel._t("category.sensors"), `${language}: sensors`);
  }
});

test("a stale configuration callback cannot overwrite a newer connection at the same language", async () => {
  const { Panel } = setup();
  const panel = new Panel();
  panel._renderSoon = () => {};
  let finish;
  panel._hass = {
    connection: {},
    locale: { language: "fr" },
    localize: () => "",
    loadFragmentTranslation: (fragment) =>
      fragment === "config"
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(() => "FR stale connection"),
  };
  const old = panel._ensureStateTranslations();
  await Promise.resolve();
  panel._hass = {
    connection: {},
    locale: { language: "fr" },
    localize: () => "",
    loadFragmentTranslation: async () => () => "FR new connection",
  };
  await panel._ensureStateTranslations();
  finish(() => "FR stale connection");
  await old;
  assert.equal(panel._t("category.sensors"), "FR new connection");
});
