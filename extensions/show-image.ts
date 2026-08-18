import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { readFile } from "node:fs/promises";
import { isAbsolute, resolve as resolvePath, extname } from "node:path";

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
};

const IMAGE_EXTS = new Set(Object.keys(MIME_BY_EXT));

/**
 * Display an image file inline in the terminal (Kitty graphics protocol).
 *
 * Returns the same `{ type: "image", data, mimeType }` content block that pi's
 * built-in `read` tool uses for images, so the TUI renders it inline even when
 * Cursor's own `read` tool (which only returns text metadata) is backing the
 * model's file reads. pi-cursor-sdk exposes this custom tool to Cursor models
 * as `pi__show_image` through its local tool bridge.
 */
export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "show_image",
    label: "Show Image",
    description:
      "Display an image file (png, jpg, gif, webp, bmp, avif, svg) inline in the terminal so the user can see it. Use this instead of descriptions when the user asks to view an image or when an image should be shown on screen. Returns an image block that pi renders with the Kitty graphics protocol.",
    promptSnippet: "show_image <path>: render an image file inline in the terminal.",
    parameters: Type.Object({
      path: Type.String({
        description: "Path to the image file, relative to the working directory or absolute",
      }),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const rawPath = params?.path ?? "";
      if (typeof rawPath !== "string" || rawPath.length === 0) {
        return {
          content: [{ type: "text", text: "show_image: missing path argument" }],
          details: {},
          isError: true,
        };
      }

      const ext = extname(rawPath).toLowerCase();
      const useText = (text: string, isError: boolean) => ({
        content: [{ type: "text", text }],
        details: { path: rawPath },
        isError,
      });

      if (!IMAGE_EXTS.has(ext)) {
        return useText(
          `show_image: ${rawPath} is not a supported image type (${ext || "no extension"}). Supported: ${[...IMAGE_EXTS].join(", ")}`,
          true,
        );
      }

      const mimeType = MIME_BY_EXT[ext];
      const absolutePath = isAbsolute(rawPath) ? rawPath : resolvePath(ctx.cwd, rawPath);

      let buffer: Buffer;
      try {
        if (signal?.aborted) throw new Error("Operation aborted");
        buffer = await readFile(absolutePath);
      } catch (error) {
        if (signal?.aborted) return useText("show_image: operation aborted", false);
        return useText(
          `show_image: cannot read ${absolutePath}: ${error instanceof Error ? error.message : String(error)}`,
          true,
        );
      }

      const data = buffer.toString("base64");
      const details: Record<string, unknown> = { path: absolutePath };
      if (ctx?.model) {
        details.input = [`${ctx.model.provider}/${ctx.model.id}`];
      }

      return {
        content: [
          { type: "text", text: `Read image file [${mimeType}] (${buffer.length} bytes)` },
          { type: "image", data, mimeType },
        ],
        details,
      };
    },
  });
}
