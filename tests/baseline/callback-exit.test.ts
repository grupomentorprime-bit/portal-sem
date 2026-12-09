import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { growthOsCallbackOrigin } from "../../src/lib/connect/policy";
import { absoluteCallbackExit } from "../../src/lib/nelzuri-app";

const HOST = "https://growthos.mentorprime.cl";

describe("salida del callback", () => {
  it("convierte /escritorio en una URL absoluta del mismo host", () => {
    const location = absoluteCallbackExit(HOST, "/escritorio");
    assert.equal(location, `${HOST}/escritorio`);
    assert.equal(new URL(location).href, `${HOST}/escritorio`);
  });

  it("conserva el escritorio separado cuando ya es absoluto", () => {
    const desk = "https://nelzuri.mentorprime.cl/escritorio";
    assert.equal(absoluteCallbackExit(HOST, desk), desk);
  });
});

describe("canje de Growth OS desde el escritorio local", () => {
  const published = "https://growthos.mentorprime.cl";
  const local = "http://localhost:3000";

  it("en desarrollo acepta el loopback aunque APP_URL sea el dominio publicado", () => {
    assert.equal(
      growthOsCallbackOrigin({
        requestOrigin: local,
        configuredOrigin: published,
        nodeEnv: "development",
      }),
      local
    );
  });

  it("en producción no acepta un host distinto del configurado", () => {
    assert.equal(
      growthOsCallbackOrigin({
        requestOrigin: local,
        configuredOrigin: published,
        nodeEnv: "production",
      }),
      null
    );
    assert.equal(
      growthOsCallbackOrigin({
        requestOrigin: published,
        configuredOrigin: published,
        nodeEnv: "production",
      }),
      published
    );
  });

  it("en desarrollo no acepta otro host público", () => {
    assert.equal(
      growthOsCallbackOrigin({
        requestOrigin: "https://evil.example",
        configuredOrigin: published,
        nodeEnv: "development",
      }),
      null
    );
  });
});
