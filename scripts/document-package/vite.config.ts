import vinext from "vinext";
import { defineConfig } from "vite";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, relative } from "node:path";
import { createHash } from "node:crypto";
import { DOC_PROFILE, DOC_PROFILE_SHA } from "./profile.mjs";

function closureEvidence() {
  return {
    name: "doc-package-closure-evidence",
    generateBundle(options: { dir?: string }, bundle: Record<string, unknown>) {
      const cwd = process.cwd();
      const chunks = Object.values(bundle).filter((item): item is {
        type: "chunk"; fileName: string; code: string; facadeModuleId: string | null; imports: string[]; dynamicImports: string[];
        modules: Record<string, { renderedLength?: number }>;
      } => (item as { type?: string }).type === "chunk").map(chunk => ({
        file: chunk.fileName, facade: chunk.facadeModuleId?.replaceAll("\\", "/").replace(cwd.replaceAll("\\", "/") + "/", "") ?? null,
        imports: chunk.imports, dynamicImports: chunk.dynamicImports,
        modules: Object.entries(chunk.modules).map(([id, info]) => ({
          id: id.replaceAll("\\", "/").replaceAll(cwd.replaceAll("\\", "/"), "<source>"),
          renderedLength: info.renderedLength ?? null,
        })),
      }));
      const data = JSON.stringify({ output: relative(cwd, resolve(options.dir ?? "dist")).replaceAll("\\", "/"), chunks }, null, 2) + "\n";
      const hash = createHash("sha256").update(data).digest("hex");
      const output = resolve(cwd, "../closure");
      mkdirSync(output, { recursive: true });
      writeFileSync(resolve(output, hash + ".json"), data);
      for (const item of Object.values(bundle)) {
        const chunk = item as { type: string; facadeModuleId?: string; fileName?: string; code?: string };
        if (chunk.type !== "chunk" || chunk.facadeModuleId?.replaceAll("\\", "/") !== resolve(cwd, DOC_PROFILE.workerSource).replaceAll("\\", "/")) continue;
        if (!chunk.fileName || !/^assets\/[A-Za-z0-9_.-]+\.js$/.test(chunk.fileName) || chunk.code === undefined) throw new Error("DOC_BUILD_WORKER_PATH");
        const bytes = Buffer.from(chunk.code);
        const map = { schemaVersion: 1, profile: DOC_PROFILE.profile, sourceEntry: DOC_PROFILE.workerSource,
          sourceSha256: createHash("sha256").update(readFileSync(resolve(cwd, DOC_PROFILE.workerSource))).digest("hex"),
          outputPath: "dist/client/" + chunk.fileName, publicUrl: "/" + chunk.fileName,
          sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length,
          mediaType: "text/javascript; charset=utf-8", bundleProfileSha256: DOC_PROFILE_SHA };
        writeFileSync(resolve(cwd, "../doc-build-map.json"), JSON.stringify(map, null, 2) + "\n", { flag: "wx" });
      }
    },
  };
}

export default defineConfig({
  plugins: [vinext(), closureEvidence()],
  worker: { plugins: () => [closureEvidence()] },
  define: {
    "process.env.NEXT_PUBLIC_LOCAL_BETA": JSON.stringify("1"),
    "process.env.NEXT_PUBLIC_TOPOLOGY_STORAGE": JSON.stringify("local"),
  },
  build: { sourcemap: false },
});
