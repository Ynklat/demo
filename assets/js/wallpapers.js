/* ==========================================================================
   展示项注册表（Demo 独立展示版）
   ========================================================================== */

import { createHanabiFestivalWallpaper } from "./hanabi-festival.js";

export const wallpapers = [
  {
    id: "hanabi-festival",
    title: "夏夜花火大会",
    subtitle:
      "实时 3D WebGL 滨河夏夜渲染，支持镜头开关、点按调节视角与点击放烟花",
    tag: "3D · 壁纸",
    baseColor: "#0c1226",
    supportsDayNight: false,
    supportsCameraControl: true,
    create: createHanabiFestivalWallpaper,
  },
];

export const demoPages = [
  {
    id: "stickmen-game",
    href: "stickmen.html",
    title: "火柴人互动游戏",
    subtitle:
      "50 种心情火柴人丢鱼板 🍥 / 炸弹 💣，支持口袋蓄力喷射与两级爆震特效",
    tag: "互动 · 游戏",
  },
];
