import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem } from "@earendil-works/pi-tui";
import { Box, Image, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { readdirSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, join, resolve as resolvePath } from "node:path";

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
const ENTRY_TYPE = "show-image";
const MAX_COMPLETIONS = 50;

type LoadedImage = {
  absolutePath: string;
  mimeType: string;
  data: string;
  byteLength: number;
};

type LoadImageResult =
  | { ok: true; image: LoadedImage }
  | { ok: false; error: string; aborted?: boolean };

type ShowImageEntry = {
  path: string;
  mimeType: string;
  data: string;
  byteLength: number;
};

function stripQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function expandUserPath(rawPath: string, cwd: string): string {
  const path = stripQuotes(rawPath.trim());
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return resolvePath(homedir(), path.slice(2));
  if (isAbsolute(path)) return path;
  return resolvePath(cwd, path);
}

function quoteIfNeeded(path: string): string {
  if (/[\s'"\\]/.test(path)) {
    return `"${path.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return path;
}

async function loadImage(rawPath: string, cwd: string, signal?: AbortSignal): Promise<LoadImageResult> {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { ok: false, error: "show_image: missing path argument" };
  }

  const ext = extname(stripQuotes(trimmed)).toLowerCase();
  if (!IMAGE_EXTS.has(ext)) {
    return {
      ok: false,
      error: `show_image: ${trimmed} is not a supported image type (${ext || "no extension"}). Supported: ${[...IMAGE_EXTS].join(", ")}`,
    };
  }

  const absolutePath = expandUserPath(trimmed, cwd);

  try {
    if (signal?.aborted) throw new Error("Operation aborted");
    const buffer = await readFile(absolutePath);
    return {
      ok: true,
      image: {
        absolutePath,
        mimeType: MIME_BY_EXT[ext],
        data: buffer.toString("base64"),
        byteLength: buffer.length,
      },
    };
  } catch (error) {
    if (signal?.aborted) {
      return { ok: false, error: "show_image: operation aborted", aborted: true };
    }
    return {
      ok: false,
      error: `show_image: cannot read ${absolutePath}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

function getImagePathCompletions(prefix: string, cwd: string): AutocompleteItem[] | null {
  const quoted = prefix.startsWith('"') || prefix.startsWith("'");
  const rawPrefix = quoted ? prefix.slice(1) : prefix;

  let searchDir: string;
  let searchName: string;
  let displayDir: string;

  if (rawPrefix === "~" || rawPrefix.endsWith("/")) {
    searchDir = expandUserPath(rawPrefix === "~" ? "~" : rawPrefix, cwd);
    searchName = "";
    displayDir = rawPrefix.endsWith("/") ? rawPrefix : `${rawPrefix}/`;
  } else {
    const slash = rawPrefix.lastIndexOf("/");
    displayDir = slash >= 0 ? rawPrefix.slice(0, slash + 1) : "";
    searchName = slash >= 0 ? rawPrefix.slice(slash + 1) : rawPrefix;
    searchDir = displayDir ? expandUserPath(displayDir, cwd) : cwd;
  }

  let entries;
  try {
    entries = readdirSync(searchDir, { withFileTypes: true });
  } catch {
    return null;
  }

  const items: AutocompleteItem[] = [];
  for (const entry of entries) {
    if (searchName && !entry.name.toLowerCase().startsWith(searchName.toLowerCase())) continue;
    if (!searchName.startsWith(".") && entry.name.startsWith(".")) continue;

    let isDirectory = entry.isDirectory();
    if (!isDirectory && entry.isSymbolicLink()) {
      try {
        isDirectory = statSync(join(searchDir, entry.name)).isDirectory();
      } catch {
        isDirectory = false;
      }
    }

    const ext = extname(entry.name).toLowerCase();
    if (!isDirectory && !IMAGE_EXTS.has(ext)) continue;

    const relativePath = `${displayDir}${entry.name}${isDirectory ? "/" : ""}`;
    items.push({
      value: quoteIfNeeded(relativePath),
      label: basename(entry.name) + (isDirectory ? "/" : ""),
      description: isDirectory ? "directory" : ext.slice(1),
    });
  }

  items.sort((a, b) => a.label.localeCompare(b.label));
  if (items.length === 0) return null;
  return items.length > MAX_COMPLETIONS ? items.slice(0, MAX_COMPLETIONS) : items;
}

function useText(text: string, rawPath: string, isError: boolean) {
  return {
    content: [{ type: "text" as const, text }],
    details: { path: rawPath },
    isError,
  };
}

/**
 * Display an image file inline in the terminal (Kitty graphics protocol).
 *
 * Returns the same `{ type: "image", data, mimeType }` content block that pi's
 * built-in `read` tool uses for images, so the TUI renders it inline even when
 * Cursor's own `read` tool (which only returns text metadata) is backing the
 * model's file reads. pi-cursor-sdk exposes this custom tool to Cursor models
 * as `pi__show_image` through its local tool bridge.
 *
 * `/icat` and `/show` display the same image immediately, without an LLM turn.
 */
export default function (pi: ExtensionAPI) {
  let sessionCwd = process.cwd();

  pi.on("session_start", (_event, ctx) => {
    sessionCwd = ctx.cwd;
  });

  pi.registerEntryRenderer<ShowImageEntry>(ENTRY_TYPE, (entry, _options, theme) => {
    const data = entry.data;
    const box = new Box(1, 1, (text) => theme.bg("customMessageBg", text));
    if (!data?.data || !data.mimeType) {
      box.addChild(new Text(theme.fg("error", "show_image: no image data"), 0, 0));
      return box;
    }

    const header = `${data.path} (${data.byteLength} bytes)`;
    box.addChild(new Text(theme.fg("accent", header), 0, 0));
    box.addChild(
      new Image(data.data, data.mimeType, { fallbackColor: (s) => theme.fg("dim", s) }, { filename: data.path }),
    );
    return box;
  });

  const showCommand = {
    description: "Display an image file inline in the terminal",
    getArgumentCompletions: (prefix: string) => getImagePathCompletions(prefix, sessionCwd),
    async handler(args: string, ctx: ExtensionCommandContext) {
      const rawPath = args.trim();
      if (!rawPath) {
        ctx.ui.notify("Usage: /icat <image_file_path> (alias: /show)", "warning");
        return;
      }

      const result = await loadImage(rawPath, ctx.cwd, ctx.signal);
      if (!result.ok) {
        ctx.ui.notify(result.error, "error");
        return;
      }

      pi.appendEntry<ShowImageEntry>(ENTRY_TYPE, {
        path: result.image.absolutePath,
        mimeType: result.image.mimeType,
        data: result.image.data,
        byteLength: result.image.byteLength,
      });
    },
  };

  pi.registerCommand("icat", showCommand);
  pi.registerCommand("show", showCommand);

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
        return useText("show_image: missing path argument", rawPath, true);
      }

      const result = await loadImage(rawPath, ctx.cwd, signal);
      if (!result.ok) {
        return useText(result.error, rawPath, !result.aborted);
      }

      const details: Record<string, unknown> = { path: result.image.absolutePath };
      if (ctx?.model) {
        details.input = [`${ctx.model.provider}/${ctx.model.id}`];
      }

      return {
        content: [
          {
            type: "text",
            text: `Read image file [${result.image.mimeType}] (${result.image.byteLength} bytes)`,
          },
          { type: "image", data: result.image.data, mimeType: result.image.mimeType },
        ],
        details,
      };
    },
  });
}
