import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { matchesGlob, relative, sep } from "node:path";
import test from "node:test";
import ts from "typescript";

test("every named JS test belongs to a test command", () => {
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
  const suites = {
    test: "tests/*.test.mjs",
  };
  for (const [command, glob] of Object.entries(suites)) {
    assert.ok(
      scripts[command].split(/\s+/).includes(glob),
      `Missing ${glob} in ${command}`,
    );
  }
  const cases = readdirSync("tests", { recursive: true })
    .map((path) => "tests/" + path.split(sep).join("/"))
    .filter((path) => /\.(test|spec)\.[cm]?js$/i.test(path));
  assert.deepEqual(
    cases.filter(
      (path) => !Object.values(suites).some((glob) => matchesGlob(path, glob)),
    ),
    [],
    "Use tests/*.test.mjs or explicitly wire a new suite into check and CI.",
  );
});

test("new application modules participate in checkJs", () => {
  const config = ts.getParsedCommandLineOfConfigFile(
    "tsconfig.json",
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (error) =>
        assert.fail(String(error.messageText)),
    },
  );
  assert.equal(config.options.checkJs, true);
  const program = ts.createProgram(config.fileNames, config.options);
  const checked = new Set(
    program
      .getSourceFiles()
      .filter(
        (source) =>
          !source.isDeclarationFile &&
          !/^\s*\/\/\s*@ts-nocheck\b/m.test(source.text),
      )
      .map((source) =>
        relative(process.cwd(), source.fileName).split(sep).join("/"),
      ),
  );
  const previous = JSON.parse(readFileSync("tests/type-gaps.json", "utf8"));
  const current = ts.sys
    .readDirectory(
      ".",
      [".js", ".cjs", ".mjs"],
      [
        "**/node_modules/**",
        "**/vendor/**",
        "**/.build/**",
        ".wrangler/**",
        "dist/**",
        "legacy/**",
        "tests/**",
        "scripts/**",
      ],
      ["**/*"],
    )
    .map((path) => relative(process.cwd(), path).split(sep).join("/"));
  assert.deepEqual(
    current.filter((file) => !checked.has(file)).sort(),
    previous.sort(),
    "Include new modules in checkJs. Retire resolved entries from tests/type-gaps.json.",
  );
});
