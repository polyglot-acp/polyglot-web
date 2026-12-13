import type { AtmospherePlugin } from "../types";

export const noneAtmospherePlugin: AtmospherePlugin = {
  id: "none",
  label: { zh: "纯净背景", en: "Clean Canvas" },
  description: {
    zh: "关闭背景视觉层，专注文字输入",
    en: "Disable backdrop layer for a pure solid surface",
  },
  render: () => null,
};
