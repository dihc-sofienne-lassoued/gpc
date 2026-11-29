
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const packageDir = path.resolve(scriptDir, "..");
const rootDir = path.resolve(packageDir, "../..");
const outputDir = path.join(packageDir, "dist");

const packageName = "@dihc-sofienne-lassoued/gpc";

const internalPackages = {
  "@gpc-cli/api": path.join(rootDir, "packages/api/src/index.ts"),
  "@gpc-cli/auth": path.join(rootDir, "packages/auth/src/index.ts"),
  "@dihc-sofienne-lassoued/gpc-auth": path.join(
    rootDir,
    "packages/auth/src/index.ts",
  ),
  "@gpc-cli/config": path.join(rootDir, "packages/config/src/index.ts"),
  "@gpc-cli/core": path.join(rootDir, "packages/core/src/index.ts"),
  "@gpc-cli/plugin-sdk": path.join(
    rootDir,
    "packages/plugin-sdk/src/index.ts",
  ),
  "@gpc-cli/plugin-ci": path.join(
    rootDir,
    "plugins/plugin-ci/src/index.ts",
  ),
};

const workspaceBuilds = [
  "@dihc-sofienne-lassoued/gpc-auth",
  "@gpc-cli/api",
  "@gpc-cli/config",
  "@gpc-cli/plugin-sdk",
  "@gpc-cli/core",
  "@gpc-cli/plugin-ci",
  "@gpc-cli/cli",
];

const modules = [
  { name: "api", entry: internalPackages["@gpc-cli/api"] },
  { name: "auth", entry: internalPackages["@gpc-cli/auth"] },
  { name: "config", entry: internalPackages["@gpc-cli/config"] },
  { name: "core", entry: internalPackages["@gpc-cli/core"] },
  { name: "plugin-sdk", entry: internalPackages["@gpc-cli/plugin-sdk"] },
  { name: "plugin-ci", entry: internalPackages["@gpc-cli/plugin-ci"] },
];

function runWorkspaceBuilds() {
  for (const packageToBuild of workspaceBuilds) {
    console.log(`\n=== Building workspace package: ${packageToBuild} ===`);

    execFileSync("pnpm", ["--filter", packageToBuild, "build"], {
      cwd: rootDir,
      stdio: "inherit",
    });
  }
}

function internalAliasPlugin() {
  return {
    name: "gpc-internal-aliases",
    setup(buildContext) {
      buildContext.onResolve({ filter: /^@gpc-cli\// }, (args) => {
        const target = internalPackages[args.path];
        return target ? { path: target } : undefined;
      });

      buildContext.onResolve(
        { filter: /^@dihc-sofienne-lassoued\/gpc-auth$/ },
        () => ({
          path: internalPackages["@gpc-cli/auth"],
        }),
      );
    },
  };
}

async function buildLibraryModules() {
  for (const module of modules) {
    const outfile = path.join(outputDir, module.name, "index");

    console.log(`\n=== Building ${module.name} (ESM) ===`);

    await build({
      entryPoints: [module.entry],
      outfile: `${outfile}.js`,
      bundle: true,
      platform: "node",
      target: "node20",
      format: "esm",
      packages: "external",
      sourcemap: true,
      plugins: [internalAliasPlugin()],
      logLevel: "info",
    });

    console.log(`\n=== Building ${module.name} (CommonJS) ===`);

    await build({
      entryPoints: [module.entry],
      outfile: `${outfile}.cjs`,
      bundle: true,
      platform: "node",
      target: "node20",
      format: "cjs",
      packages: "external",
      sourcemap: true,
      plugins: [internalAliasPlugin()],
      logLevel: "info",
    });
  }
}

async function buildCli() {
  console.log("\n=== Building CLI (ESM with code splitting) ===");

  const cliDir = path.join(outputDir, "cli");
  const manifest = JSON.parse(
    fs.readFileSync(path.join(packageDir, "package.json"), "utf8"),
  );

  await build({
    entryPoints: {
      index: path.join(rootDir, "packages/cli/src/index.ts"),
      bin: path.join(rootDir, "packages/cli/src/bin.ts"),
    },
    outdir: cliDir,
    bundle: true,
    platform: "node",
    target: "node20",
    format: "esm",
    splitting: true,
    packages: "external",
    chunkNames: "chunks/[name]-[hash]",
    entryNames: "[name]",
    sourcemap: true,
    banner: {
      js: "#!/usr/bin/env node",
    },
    define: {
      "process.env.__GPC_VERSION": JSON.stringify(manifest.version),
    },
    plugins: [internalAliasPlugin()],
    logLevel: "info",
  });

  const docsCandidates = [
    path.join(rootDir, "packages/cli/dist/generated/docs-bundle.json"),
    path.join(rootDir, "packages/cli/src/generated/docs-bundle.json"),
  ];

  const docsSource = docsCandidates.find((candidate) =>
    fs.existsSync(candidate),
  );

  if (!docsSource) {
    throw new Error(
      `CLI documentation bundle not found. Checked:\n${docsCandidates.join("\n")}`,
    );
  }

  const docsDestination = path.join(cliDir, "generated/docs-bundle.json");

  fs.mkdirSync(path.dirname(docsDestination), { recursive: true });
  fs.copyFileSync(docsSource, docsDestination);
  fs.chmodSync(path.join(cliDir, "bin.js"), 0o755);
}

function rewriteDeclarationImports(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing declaration file: ${filePath}`);
  }

  let content = fs.readFileSync(filePath, "utf8");

  const replacements = {
    "@gpc-cli/api": `${packageName}/api`,
    "@gpc-cli/auth": `${packageName}/auth`,
    "@dihc-sofienne-lassoued/gpc-auth": `${packageName}/auth`,
    "@gpc-cli/config": `${packageName}/config`,
    "@gpc-cli/core": `${packageName}/core`,
    "@gpc-cli/plugin-sdk": `${packageName}/plugin-sdk`,
    "@gpc-cli/plugin-ci": `${packageName}/plugin-ci`,
  };

  for (const [original, replacement] of Object.entries(replacements)) {
    const escaped = original.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const pattern = new RegExp(
      `(\\bfrom\\s+|\\bimport\\s*\\(\\s*)(["'])${escaped}\\2`,
      "g",
    );

    content = content.replace(
      pattern,
      (match, prefix, quote) => `${prefix}${quote}${replacement}${quote}`,
    );
  }

  fs.writeFileSync(filePath, content);
}

function copyDeclarations() {
  const declarationSources = [
    ["packages/api/dist/index.d.ts", "api/index.d.ts", true],
    ["packages/auth/dist/index.d.ts", "auth/index.d.ts", true],
    ["packages/config/dist/index.d.ts", "config/index.d.ts", true],
    ["packages/core/dist/index.d.ts", "core/index.d.ts", true],
    ["packages/plugin-sdk/dist/index.d.ts", "plugin-sdk/index.d.ts", true],
    ["plugins/plugin-ci/dist/index.d.ts", "plugin-ci/index.d.ts", true],
    ["packages/cli/dist/index.d.ts", "cli/index.d.ts", false],
  ];

  console.log("\n=== Copying and rewriting TypeScript declarations ===");

  for (const [source, destination, needsCommonJs] of declarationSources) {
    const sourcePath = path.join(rootDir, source);
    const destinationPath = path.join(outputDir, destination);

    if (!fs.existsSync(sourcePath)) {
      throw new Error(`Build declarations first: ${sourcePath}`);
    }

    fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
    fs.copyFileSync(sourcePath, destinationPath);

    rewriteDeclarationImports(destinationPath);

    if (needsCommonJs) {
      const commonJsPath = destinationPath.replace(/\.d\.ts$/, ".d.cts");
      fs.copyFileSync(destinationPath, commonJsPath);
    }
  }
}

function verifyOutput() {
  const libraryNames = [
    "api",
    "auth",
    "config",
    "core",
    "plugin-sdk",
    "plugin-ci",
  ];

  const requiredFiles = [
    ...libraryNames.flatMap((name) => [
      `${name}/index.js`,
      `${name}/index.cjs`,
      `${name}/index.d.ts`,
      `${name}/index.d.cts`,
    ]),
    "cli/index.js",
    "cli/index.d.ts",
    "cli/bin.js",
    "cli/generated/docs-bundle.json",
  ];

  const missing = requiredFiles.filter(
    (file) => !fs.existsSync(path.join(outputDir, file)),
  );

  if (missing.length > 0) {
    throw new Error(
      `Unified package build is incomplete:\n${missing.join("\n")}`,
    );
  }

  const binPath = path.join(outputDir, "cli/bin.js");
  const binMode = fs.statSync(binPath).mode;

  if ((binMode & 0o111) === 0) {
    throw new Error("CLI executable does not have execute permissions.");
  }

  console.log("Unified package output verification passed.");
}

async function main() {
  runWorkspaceBuilds();

  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });

  await buildLibraryModules();
  await buildCli();
  copyDeclarations();
  verifyOutput();

  console.log("\nUnified GPC package build completed.");
}

main().catch((error) => {
  console.error("\nUnified GPC package build failed:");
  console.error(error);
  process.exitCode = 1;
});
