import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { defaultDataDir } from "../src/store.js";

describe("where the requests file lives", () => {
  const home = "/home/ada";

  it("uses the variable when it is an absolute path", () => {
    expect(defaultDataDir({ RIGHT_OF_ACCESS_DATA_DIR: "/srv/requests" }, "linux", home)).toBe("/srv/requests");
  });

  it("expands a leading ~, because client configs do not go through a shell", () => {
    expect(defaultDataDir({ RIGHT_OF_ACCESS_DATA_DIR: "~/requests" }, "linux", home)).toBe(join(home, "requests"));
    expect(defaultDataDir({ RIGHT_OF_ACCESS_DATA_DIR: "~" }, "linux", home)).toBe(home);
    expect(defaultDataDir({ RIGHT_OF_ACCESS_DATA_DIR: "~\\requests" }, "win32", home)).toBe(join(home, "requests"));
  });

  it("refuses a relative path instead of writing wherever the client started it", () => {
    expect(() => defaultDataDir({ RIGHT_OF_ACCESS_DATA_DIR: "requests" }, "linux", home)).toThrow(/absolute path/);
  });

  it("follows XDG_DATA_HOME only when it is absolute, as the XDG spec says", () => {
    expect(defaultDataDir({ XDG_DATA_HOME: "/data" }, "linux", home)).toBe(join("/data", "right-of-access"));
    expect(defaultDataDir({ XDG_DATA_HOME: "data" }, "linux", home)).toBe(join(home, ".local", "share", "right-of-access"));
    expect(defaultDataDir({ XDG_DATA_HOME: "" }, "linux", home)).toBe(join(home, ".local", "share", "right-of-access"));
  });

  it("uses %LOCALAPPDATA% on Windows and ~/.local/share elsewhere", () => {
    const local = join("C:", "Users", "ada", "AppData", "Local");
    expect(defaultDataDir({ LOCALAPPDATA: local }, "win32", home)).toBe(join(local, "right-of-access"));
    expect(defaultDataDir({ LOCALAPPDATA: local }, "darwin", home)).toBe(join(home, ".local", "share", "right-of-access"));
    expect(defaultDataDir({}, "win32", home)).toBe(join(home, ".local", "share", "right-of-access"));
  });
});

