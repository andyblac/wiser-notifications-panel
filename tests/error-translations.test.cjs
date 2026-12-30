const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { resolve } = require("node:path");
const vm = require("node:vm");
const source = readFileSync(
  resolve(__dirname, "../src/wiser-notifications-panel.js"),
  "utf8",
);
const start = source.indexOf("  const errorMessage =");
const end = source.indexOf("  function languageFor(", start);
const logs = [];
const context = vm.createContext({
  console: { error: (...args) => logs.push(args) },
});
vm.runInContext(
  source.slice(start, end) + "globalThis.request=callWiserWS;",
  context,
);
const languages = readdirSync(
  resolve(__dirname, "../src/localize/languages"),
).filter((name) => name.endsWith(".json"));
test("notification requests localize HA metadata and retain English details in every language", async () => {
  for (const language of languages) {
    const error = {
      message:
        "Wiser accepted the change, but the updated state could not be read",
      translation_domain: "wiser",
      translation_key: "notification_refresh_failed",
    };
    const hass = {
      callWS: async () => {
        throw error;
      },
      loadBackendTranslation: async (category, domains) => {
        assert.equal(category, "exceptions");
        assert.deepEqual(Array.from(domains), ["wiser"]);
        return (key) => {
          assert.equal(
            key,
            "component.wiser.exceptions.notification_refresh_failed.message",
          );
          return `${language}: translated refresh error`;
        };
      },
    };
    await assert.rejects(
      context.request(hass, { type: "wiser/notification/enable" }),
      (value) => {
        assert.equal(value.message, `${language}: translated refresh error`);
        assert.equal(value.cause, error);
        return true;
      },
    );
    assert.equal(logs.at(-1).at(-1), error);
    assert.ok(error.message.startsWith("Wiser accepted"));
  }
});
