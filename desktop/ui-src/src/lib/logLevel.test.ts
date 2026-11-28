import { describe, expect, it } from "vitest";
import { lineLevel } from "./logLevel";

describe("lineLevel", () => {
  it("reads the level of JSON lines", () => {
    expect(lineLevel('{"level":"error","msg":"payment failed"}')).toBe("error");
    expect(lineLevel('{"ts":1,"level":"ERROR","msg":"x"}')).toBe("error");
    expect(lineLevel('{"severity":"WARNING","message":"slow"}')).toBe("warn");
    expect(lineLevel('{"level": "fatal"}')).toBe("error");
    expect(lineLevel('{"level":"info","msg":"ok"}')).toBeNull();
    expect(lineLevel('{"level":"debug"}')).toBeNull();
  });

  it("reads pino's numeric levels", () => {
    expect(lineLevel('{"level":30,"msg":"ok"}')).toBeNull();
    expect(lineLevel('{"level":40,"msg":"slow"}')).toBe("warn");
    expect(lineLevel('{"level":50,"msg":"boom"}')).toBe("error");
    expect(lineLevel('{"level":60,"msg":"dead"}')).toBe("error");
  });

  it("reads JSON after a timestamp", () => {
    expect(lineLevel('2026-11-28T10:00:00.123456789Z {"level":"error","msg":"x"}')).toBe("error");
  });

  it("reads logfmt lines", () => {
    expect(lineLevel('time=2026-11-28T10:00:00Z level=error msg="db down"')).toBe("error");
    expect(lineLevel("level=warn msg=slow")).toBe("warn");
    expect(lineLevel('level="warning" msg=slow')).toBe("warn");
    expect(lineLevel("lvl=ERR msg=x")).toBe("error");
    expect(lineLevel("level=info msg=ok")).toBeNull();
  });

  it("leaves plain lines and look-alikes alone", () => {
    expect(lineLevel("ERROR payment timeout")).toBeNull();
    expect(lineLevel("GET /health 200")).toBeNull();
    expect(lineLevel("")).toBeNull();
    // Not a level key.
    expect(lineLevel("loglevel_error=3")).toBeNull();
    expect(lineLevel("sublevel=error")).toBeNull();
    expect(lineLevel("level=errors")).toBeNull();
    expect(lineLevel('{"msg":"level=error in the text"}')).toBeNull();
  });
});
