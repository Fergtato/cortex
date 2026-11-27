/* The built-in theme catalogue: a lazy chunk (see loadThemeCatalog). Generated files: scripts/build-themes.mjs. */
import { themeSchema, type Theme } from "./schema";
import t_catppuccin_latte from "../../themes/catppuccin-latte.json";
import t_catppuccin_frappe from "../../themes/catppuccin-frappe.json";
import t_catppuccin_macchiato from "../../themes/catppuccin-macchiato.json";
import t_catppuccin_mocha from "../../themes/catppuccin-mocha.json";
import t_nord_polar from "../../themes/nord-polar.json";
import t_nord_snow from "../../themes/nord-snow.json";
import t_gruvbox_dark from "../../themes/gruvbox-dark.json";
import t_gruvbox_light from "../../themes/gruvbox-light.json";
import t_solarized_dark from "../../themes/solarized-dark.json";
import t_solarized_light from "../../themes/solarized-light.json";
import t_tokyo_night from "../../themes/tokyo-night.json";
import t_tokyo_storm from "../../themes/tokyo-storm.json";
import t_tokyo_day from "../../themes/tokyo-day.json";
import t_one_dark from "../../themes/one-dark.json";
import t_one_light from "../../themes/one-light.json";
import t_dracula from "../../themes/dracula.json";
import t_alucard from "../../themes/alucard.json";
import t_rose_pine_main from "../../themes/rose-pine-main.json";
import t_rose_pine_moon from "../../themes/rose-pine-moon.json";
import t_rose_pine_dawn from "../../themes/rose-pine-dawn.json";
import t_clay_light from "../../themes/clay-light.json";
import t_clay_dark from "../../themes/clay-dark.json";
import t_contrast_dark from "../../themes/contrast-dark.json";
import t_contrast_light from "../../themes/contrast-light.json";
import t_phosphor_amber from "../../themes/phosphor-amber.json";
import t_phosphor_green from "../../themes/phosphor-green.json";
import t_phosphor_white from "../../themes/phosphor-white.json";
import t_blueprint from "../../themes/blueprint.json";
import t_drafting from "../../themes/drafting.json";
import t_bevel_light from "../../themes/bevel-light.json";
import t_bevel_dark from "../../themes/bevel-dark.json";
import t_mono_paper from "../../themes/mono-paper.json";
import t_mono_night from "../../themes/mono-night.json";

/** Ids are stable: they are saved in user settings. Order is the order of the cards. */
export const CATALOG: Record<string, Theme> = {
  "catppuccin-latte": themeSchema.parse(t_catppuccin_latte),
  "catppuccin-frappe": themeSchema.parse(t_catppuccin_frappe),
  "catppuccin-macchiato": themeSchema.parse(t_catppuccin_macchiato),
  "catppuccin-mocha": themeSchema.parse(t_catppuccin_mocha),
  "nord-polar": themeSchema.parse(t_nord_polar),
  "nord-snow": themeSchema.parse(t_nord_snow),
  "gruvbox-dark": themeSchema.parse(t_gruvbox_dark),
  "gruvbox-light": themeSchema.parse(t_gruvbox_light),
  "solarized-dark": themeSchema.parse(t_solarized_dark),
  "solarized-light": themeSchema.parse(t_solarized_light),
  "tokyo-night": themeSchema.parse(t_tokyo_night),
  "tokyo-storm": themeSchema.parse(t_tokyo_storm),
  "tokyo-day": themeSchema.parse(t_tokyo_day),
  "one-dark": themeSchema.parse(t_one_dark),
  "one-light": themeSchema.parse(t_one_light),
  "dracula": themeSchema.parse(t_dracula),
  "alucard": themeSchema.parse(t_alucard),
  "rose-pine-main": themeSchema.parse(t_rose_pine_main),
  "rose-pine-moon": themeSchema.parse(t_rose_pine_moon),
  "rose-pine-dawn": themeSchema.parse(t_rose_pine_dawn),
  "clay-light": themeSchema.parse(t_clay_light),
  "clay-dark": themeSchema.parse(t_clay_dark),
  "contrast-dark": themeSchema.parse(t_contrast_dark),
  "contrast-light": themeSchema.parse(t_contrast_light),
  "phosphor-amber": themeSchema.parse(t_phosphor_amber),
  "phosphor-green": themeSchema.parse(t_phosphor_green),
  "phosphor-white": themeSchema.parse(t_phosphor_white),
  "blueprint": themeSchema.parse(t_blueprint),
  "drafting": themeSchema.parse(t_drafting),
  "bevel-light": themeSchema.parse(t_bevel_light),
  "bevel-dark": themeSchema.parse(t_bevel_dark),
  "mono-paper": themeSchema.parse(t_mono_paper),
  "mono-night": themeSchema.parse(t_mono_night),
};
