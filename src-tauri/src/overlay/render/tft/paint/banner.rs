//! R22-A2 Hardware Strip: the standalone Cheat Code banner. Coordinates are
//! logical pixels at 426 px width; Canvas applies the game HUD scale.
use super::*;
use super::super::cheat::{self, Action, Mode, Reset, RewardToken, View};

use cheat::banner::{camera_rect, chevron_rect, COLLAPSED_WIDTH, FULL_WIDTH as BANNER_W, HEADER_HEIGHT};
const OVERLAY: u32 = 0xee111114;
const SURFACE1: u32 = 0xff131316;
const MATTE: u32 = 0xff111114;
const SAGE_FILL: u32 = 0x1fc5e39e;
const SAGE_EDGE: u32 = 0x73c5e39e;
const LOSS_FILL: u32 = 0x29ef8f89;
const LOSS_EDGE: u32 = 0x7aef8f89;
const WIN_FILL: u32 = 0x2e5fcfb4;
const WIN_EDGE: u32 = 0x805fcfb4;

fn fade(color: u32, alpha: u8) -> u32 {
    (color & 0x00ffffff) | (u32::from(alpha) << 24)
}

fn ease_out(t: f32) -> f32 {
    let x = 1. - t.clamp(0., 1.);
    1. - x * x * x
}

const LOST_NOTE: &str = "Lost track, start the code again";
const HOVER_NOTE: &str = "Hover the augment to see your code";
const LOST_HOVER_NOTE: &str = "Lost track, hover the augment to see your code";

fn reset_message(reset: &Reset) -> String {
    match reset.expected {
        Some(expected) => format!("Did {} instead of {}, sequence restarted", reset.actual.label(), expected.label()),
        None => format!("Did {}, sequence restarted", reset.actual.label()),
    }
}

impl Canvas<'_> {
    pub(super) fn measure_text(&self, text: &str, size: i32, strong: bool) -> Result<i32, String> {
        let w = self.font()?.measure(text, self.px(size), strong).map_err(|e| e.to_string())?;
        Ok((w / self.scale).ceil() as i32)
    }

    fn banner_pill(&self, x: i32, y: i32, text: &str, fill: u32, edge: u32, ink: u32) -> Result<i32, String> {
        let tw = self.measure_text(text, 12, true)?;
        let w = tw + 12;
        self.slab([x, y, w, 18], 4, fill, Some(edge))?;
        self.text([x, y, w, 18], text, 12, true, ink, true)?;
        Ok(w)
    }

    fn action_mark(&self, b: Box2, action: Action, size: i32, ink: u32, icon_ink: u32) -> Result<(), String> {
        match action.icon() {
            Some(id) => {
                let x = b[0] + (b[2] - size) / 2;
                let y = b[1] + (b[3] - size) / 2;
                let _ = ink;
                self.icon([x, y, size, size], id)
            }
            None => {
                let x = b[0] + (b[2] - size + 1) / 2;
                let y = b[1] + (b[3] - size + 1) / 2;
                self.glyph([x, y, size, size], Glyph::Trash, icon_ink)
            }
        }
    }

    fn reward_icon<'a>(&self, token: &'a RewardToken) -> Option<&'a str> {
        token.icon.as_deref().filter(|id| matches!(self.panel.icons.get(*id), Some(Some(_))))
    }

    fn reward_row(&self, y: i32, tokens: &[RewardToken]) -> Result<(), String> {
        if tokens.is_empty() { return Ok(()); }
        let label_w = self.measure_text("Reward", 12, false)?;
        self.text([10, y, label_w, 18], "Reward", 12, false, TEXT_3, false)?;
        let mut x = 10 + label_w + 12;
        for token in tokens {
            if let Some(id) = self.reward_icon(token) {
                self.icon([x, y + 1, 16, 16], id)?;
                x += 20;
            }
            let w = self.measure_text(&token.text, 12, true)?;
            self.text([x, y, w, 18], &token.text, 12, true, INK, false)?;
            x += w + 12;
        }
        Ok(())
    }

    fn completion_chips<'a>(&self, tokens: &'a [RewardToken], short: bool) -> Result<Vec<(&'a str, Option<&'a str>, i32)>, String> {
        tokens.iter().map(|token| {
            let text = if short { &token.complete } else { &token.text };
            let icon = self.reward_icon(token);
            let width = 16 + if icon.is_some() { 23 } else { 0 };
            Ok((text.as_str(), icon, width + self.measure_text(text, 12, true)?))
        }).collect()
    }

    fn complete_band(&self, b: Box2) -> Result<(), String> {
        let c0 = mix_rgb(SAGE, SURFACE1, 41);
        let c1 = mix_rgb(WIN, SURFACE1, 26);
        let c2 = mix_rgb(GOLD, SURFACE1, 28);
        let steps = 128;
        for i in 0..steps {
            let f = (i as f32 + 0.5) / steps as f32;
            let color = if f < 0.38 {
                mix_rgb(c0, c1, (f / 0.38 * 255.) as u8)
            } else if f < 0.68 {
                mix_rgb(c1, c2, ((f - 0.38) / 0.30 * 255.) as u8)
            } else {
                mix_rgb(c2, SURFACE1, ((f - 0.68) / 0.32 * 255.) as u8)
            };
            let x0 = b[0] + b[2] * i / steps;
            let x1 = b[0] + b[2] * (i + 1) / steps;
            self.fill([x0, b[1], x1 - x0, b[3]], color)?;
        }
        Ok(())
    }

    pub(super) fn cheat_banner(&mut self, view: &View, now: Instant, reduced: bool, camera_seconds: Option<u64>) -> Result<(), String> {
        let collapsed = self.panel.settings.cheat_banner_collapsed;
        let width = if collapsed { COLLAPSED_WIDTH } else { BANNER_W };
        let h = if collapsed { HEADER_HEIGHT } else { cheat::banner_height(view) };
        let table = cheat::table_for_stage(view.stage).ok_or("Cheat Code stage unavailable")?;
        let err = view.reset.is_some();

        // Outer matte slab and header.
        self.slab([0, 0, width, h], 8, OVERLAY, None)?;
        self.slab([1, 1, width - 2, 31], 7, SURFACE1, None)?;
        if !collapsed { self.fill([1, 32, width - 2, 1], LINE_1)?; }
        if err {
            self.fill([1, 2, 3, h - 4], LOSS)?;
        }

        // Grip dots.
        for col in 0..2 {
            for row in 0..3 {
                self.fill([9 + col * 4, 12 + row * 3, 2, 2], fade(TEXT_3, 170))?;
            }
        }
        self.icon([27, 7, 18, 18], cheat::augment_icon(view.tier))?;
        let stage = table.label.as_str();
        self.text([52, 1, 120, 30], stage, 12, true, INK, false)?;
        let stage_w = self.measure_text(stage, 12, true)?;
        let px = 52 + stage_w + 7;

        let code_len = match &view.mode {
            Mode::Complete { code } | Mode::Progress { code, .. } => table.codes.get(*code).map(|c| c.steps.len()).unwrap_or(0),
            Mode::Candidates { .. } => 0,
        };
        let pill = match &view.mode {
            Mode::Candidates { possible, .. } => {
                let text = if view.reset.is_some() && !collapsed {
                    format!("Reset, {} possible", possible)
                } else {
                    format!("{} possible", possible)
                };
                let (fill, edge, ink) = if view.reset.is_some() {
                    (LOSS_FILL, LOSS_EDGE, LOSS)
                } else {
                    (RAISED, LINE_1, MUTED)
                };
                self.banner_pill(px, 7, &text, fill, edge, ink)?
            }
            Mode::Progress { pos, .. } => {
                let text = if view.reset.is_some() && !collapsed {
                    format!("Reset, {} / {}", pos, code_len)
                } else {
                    format!("{} / {}", (pos + 1).min(code_len.max(1)), code_len)
                };
                let (fill, edge, ink) = if view.reset.is_some() {
                    (LOSS_FILL, LOSS_EDGE, LOSS)
                } else if view.lost {
                    (RAISED, LINE_1, MUTED)
                } else {
                    (SAGE_FILL, SAGE_EDGE, SAGE)
                };
                self.banner_pill(px, 7, &text, fill, edge, ink)?
            }
            Mode::Complete { .. } => {
                let text = format!("{} / {}", code_len, code_len);
                self.banner_pill(px, 7, &text, WIN_FILL, WIN_EDGE, WIN)?
            }
        };
        let camera = camera_rect(width);
        let camera_ink = if camera_seconds.is_some() { SAGE } else { MUTED };
        self.slab(camera, 4, RAISED, Some(LINE_1))?;
        let (cx, cy) = (camera[0] + 5, camera[1] + 6);
        self.fill([cx + 4, cy - 1, 4, 2], camera_ink)?;
        self.slab([cx, cy + 1, 12, 8], 2, RAISED, Some(camera_ink))?;
        self.slab([cx + 4, cy + 3, 4, 4], 2, camera_ink, None)?;
        if let Some(seconds) = camera_seconds {
            let note = format!("Visible in screenshots, {seconds} s");
            let note_w = self.measure_text(&note, 12, false)?;
            if camera[0] - note_w - 8 >= px + pill + 8 {
                self.text([camera[0] - note_w - 8, 1, note_w, 30], &note, 12, false, SAGE, false)?;
            }
        }
        let button = chevron_rect(width);
        self.slab(button, 4, RAISED, Some(LINE_1))?;
        let (x, y) = (button[0] + 8, button[1] + 7);
        for i in 0..4 {
            let dy = if collapsed { i } else { 3 - i };
            self.fill([x + i, y + dy, 2, 2], MUTED)?;
            self.fill([x + 6 - i, y + dy, 2, 2], MUTED)?;
        }
        if collapsed {
            let edge = if err { mix_rgb(LOSS, MATTE, 140) } else { LINE_3 };
            self.slab([0, 0, width, h], 8, 0, Some(edge))?;
            return self.flush();
        }

        match &view.mode {
            Mode::Complete { code } => {
                let elapsed = view.complete_at.map_or(COMPLETE_MS_MS, |at| now.duration_since(at).as_secs_f32() * 1000.);
                let enter = ease_out(elapsed / 240.);
                let body = [1, 32, BANNER_W - 2, 54];
                self.complete_band(body)?;
                // Single sheen, left to right inside the body.
                if !reduced && (150. ..=600.).contains(&elapsed) {
                    let t = ((elapsed - 150.) / 450.).clamp(0., 1.);
                    let sweep = 1. + (1. - (1. - t).powi(3)) * ((BANNER_W - 2 - 68) as f32);
                    self.fill([sweep as i32, body[1], 68, body[3]], 0x18ffffff)?;
                }
                // Check socket pops 0.85 -> 1.03 -> 1 during its intro.
                let pop = if reduced { 1. } else if elapsed < 180. {
                    0.85 + (1.03 - 0.85) * (elapsed / 180.).clamp(0., 1.)
                } else if elapsed < 380. {
                    1.03 - 0.03 * ((elapsed - 180.) / 200.).clamp(0., 1.)
                } else { 1. };
                let badge = ((30. as f32 * pop).round() as i32).clamp(24, 32);
                let bx = 12 + (30 - badge) / 2;
                let by = 32 + 12 + (30 - badge) / 2;
                self.slab([bx, by, badge, badge], 7, mix_rgb(SAGE, DEEP_WELL, 56), Some(SAGE))?;
                self.text([bx, by, badge, badge], "✓", 16, true, SAGE, true)?;
                self.text([52, 42, 190, 19], "Cheat Code complete!", 13, true, INK, false)?;
                let sub = format!("{} ({})", cheat::augment_name(view.tier), cheat::tier_label(view.tier));
                self.text([52, 60, 190, 17], &sub, 12, true, SAGE, false)?;

                // Reward chips, staggered 40 ms.
                let min_x = 52 + self.measure_text(&sub, 12, true)?
                    .max(self.measure_text("Cheat Code complete!", 13, true)?) + 10;
                let width = |chips: &[(&str, Option<&str>, i32)]| {
                    chips.iter().map(|(_, _, w)| *w + 7).sum::<i32>() - 7
                };
                let mut chips = self.completion_chips(&view.reward, false)?;
                if 414 - width(&chips) < min_x {
                    chips = self.completion_chips(&view.reward, true)?;
                }
                let mut cx = 414 - width(&chips);
                for (i, (text, icon, w)) in chips.into_iter().enumerate() {
                    let appear = 100. + i as f32 * 40.;
                    if reduced || elapsed >= appear || enter >= 1. {
                        let e = if reduced { 1. } else { ease_out((elapsed - appear).max(0.) / 180.) };
                        let oy = if reduced { 0 } else { ((1. - e) * 3.).round() as i32 };
                        let y = 32 + (54 - 26) / 2 + oy;
                        self.slab([cx, y, w, 26], 5, DEEP_WELL, Some(mix_rgb(GOLD, SLAB, 110)))?;
                        let mut tx = cx + 8;
                        if let Some(id) = icon {
                            self.icon([tx, y + 4, 18, 18], id)?;
                            tx += 23;
                        }
                        self.text([tx, y, cx + w - 8 - tx, 26], text, 12, true, INK, false)?;
                    }
                    cx += w + 7;
                }

                // Dismiss hairline, draining linearly over 1750 ms.
                let remain = if reduced { 1. } else { 1. - (elapsed / 1750.).clamp(0., 1.) };
                self.fill([1, 86, BANNER_W - 2, 3], DEEP_WELL)?;
                let fill_w = ((BANNER_W - 2) as f32 * remain).round() as i32;
                if fill_w > 0 {
                    let c = mix_rgb(SAGE, WIN, (elapsed / 1750. * 255.).clamp(0., 255.) as u8);
                    self.fill([1, 86, fill_w, 3], c)?;
                }
                let _ = code;
                let edge = mix_rgb(SAGE, WIN, 145);
                self.slab([0, 0, BANNER_W, h], 8, 0, Some(edge))?;
                self.fill([1, 2, 3, h - 4], SAGE)?;
            }
            Mode::Candidates { candidates, .. } => {
                let well_h = 5 + 25 * candidates.len() as i32;
                self.slab([10, 40, 406, well_h], 6, DEEP_WELL, Some(LINE_1))?;
                for (row, cand) in candidates.iter().enumerate() {
                    let code = table.codes.get(cand.code).ok_or("Cheat Code candidate missing")?;
                    let ry = 40 + 4 + row as i32 * 25;
                    self.text([15, ry, 30, 22], &code.odds, 12, true, TEXT_3, false)?;
                    let steps_area = [50, ry, 361, 22];
                    let len = code.steps.len();
                    let start = if len <= 7 { 0 } else { cand.pos.saturating_sub(2).min(len - 7) };
                    let shown = len.min(7);
                    let cell_w = (steps_area[2] - 3 * (shown as i32 - 1)) / shown as i32;
                    for j in 0..shown {
                        let idx = start + j;
                        let action = code.steps[idx];
                        let cx = steps_area[0] + j as i32 * (cell_w + 3);
                        let chip = [cx, ry, cell_w, 22];
                        let state = if idx < cand.pos { 0 } else if idx == cand.pos { 1 } else { 2 };
                        let (fill, edge) = match state {
                            0 => (mix_rgb(RAISED, DEEP_WELL, 80), None),
                            1 => (mix_rgb(SAGE, RAISED, 26), Some(SAGE)),
                            _ => (RAISED, Some(LINE_1)),
                        };
                        self.slab(chip, 4, fill, edge)?;
                        let label = action.label();
                        let ink = match (state, action) {
                            (0, Action::Sell) => mix_rgb(mix_rgb(LOSS, INK, 209), DEEP_WELL, 90),
                            (0, _) => mix_rgb(MUTED, DEEP_WELL, 90),
                            (1, _) => INK,
                            (_, Action::Sell) => mix_rgb(LOSS, INK, 209),
                            _ => MUTED,
                        };
                        let tw = self.measure_text(label, 12, true)?;
                        let total = 14 + 3 + tw;
                        let ix = cx + ((cell_w - total) / 2).max(3);
                        self.action_mark([ix, ry + 4, 14, 14], action, 14, ink, ink)?;
                        self.text([ix + 17, ry, tw + 4, 22], label, 12, true, ink, false)?;
                    }
                }
                let reward_y = 40 + well_h + 2;
                self.reward_row(reward_y, &view.reward)?;
                let note_y = reward_y + cheat::REWARD_ROW_HEIGHT;
                if let Some(reset) = &view.reset {
                    self.reset_note(note_y, reset)?;
                } else if view.lost {
                    self.note(note_y, LOST_HOVER_NOTE)?;
                } else {
                    self.note(note_y, HOVER_NOTE)?;
                }
                let edge = if err { mix_rgb(LOSS, MATTE, 140) } else { LINE_3 };
                self.slab([0, 0, BANNER_W, h], 8, 0, Some(edge))?;
            }
            Mode::Progress { code, pos } => {
                let step_code = table.codes.get(*code).ok_or("Cheat Code progress missing")?;
                let len = step_code.steps.len();
                let shown = len.min(10);
                let start = if len <= 10 { 0 } else { pos.saturating_sub(4).min(len - 10) };
                self.slab([10, 40, 406, 54], 6, DEEP_WELL, Some(LINE_1))?;
                let inner_w = 396;
                let gap = 3;
                let tile_w = (inner_w - gap * (shown as i32 - 1)) / shown as i32;
                for j in 0..shown {
                    let idx = start + j;
                    let action = step_code.steps[idx];
                    let x = 15 + j as i32 * (tile_w + gap);
                    let y = 45;
                    let missed = view.reset.as_ref().and_then(|r| r.missed) == Some(idx) && idx != *pos;
                    let done = idx < *pos;
                    let now_step = idx == *pos;
                    let (fill, edge) = if now_step {
                        (WELL, Some(SAGE))
                    } else if missed {
                        (mix_rgb(LOSS, RAISED, 41), Some(LOSS))
                    } else if done {
                        (mix_rgb(BASE, DEEP_WELL, 90), None)
                    } else {
                        (RAISED, Some(LINE_1))
                    };
                    let tile = [x, y, tile_w, 44];
                    self.slab(tile, 5, fill, edge)?;
                    if now_step {
                        let cx = x + tile_w / 2;
                        self.fill([cx - 2, y - 4, 4, 4], SAGE)?;
                    }
                    if done {
                        self.slab([x + tile_w - 8, y + 3, 4, 4], 2, SAGE, None)?;
                    }
                    let ink = if now_step {
                        SAGE
                    } else if missed {
                        LOSS
                    } else if done {
                        mix_rgb(MUTED, DEEP_WELL, 75)
                    } else if action == Action::Sell {
                        mix_rgb(LOSS, INK, 209)
                    } else {
                        MUTED
                    };
                    let icon_ink = if done { mix_rgb(LOSS, DEEP_WELL, 75) } else if action == Action::Sell { LOSS } else { ink };
                    let icon_y = y + 5;
                    match action.icon() {
                        Some(id) => {
                            let ix = x + (tile_w - 18) / 2;
                            if done {
                                // Dim the bitmap via a light matte veil over it.
                                let _ = self.icon([ix, icon_y, 18, 18], id)?;
                                self.fill([ix, icon_y, 18, 18], 0x8c0c0c0f)?;
                            } else {
                                self.icon([ix, icon_y, 18, 18], id)?;
                            }
                        }
                        None => {
                            let ix = x + (tile_w - 17) / 2;
                            self.glyph([ix, icon_y, 17, 17], Glyph::Trash, icon_ink)?;
                        }
                    }
                    self.text([x, y + 24, tile_w, 16], action.label(), 12, now_step || missed, ink, true)?;
                }
                self.reward_row(99, &view.reward)?;
                let note_y = 99 + cheat::REWARD_ROW_HEIGHT;
                if let Some(reset) = &view.reset {
                    self.reset_note(note_y, reset)?;
                } else if view.lost {
                    self.lost_note(note_y)?;
                }
                let edge = if err { mix_rgb(LOSS, MATTE, 140) } else { LINE_3 };
                self.slab([0, 0, BANNER_W, h], 8, 0, Some(edge))?;
            }
        }
        self.flush()?;
        Ok(())
    }

    fn reset_note(&self, y: i32, reset: &Reset) -> Result<(), String> {
        let left = reset_message(reset);

        let right = format!("Start at {}", reset.start.label());
        let tw = self.measure_text(&right, 12, false)?;
        self.text([10, y, 396 - tw, 18], &left, 12, false, LOSS, false)?;
        self.text([416 - tw, y, tw, 18], &right, 12, false, TEXT_3, false)
    }

    fn note(&self, y: i32, text: &str) -> Result<(), String> {
        self.text([10, y, 396, 18], text, 12, false, MUTED, false)
    }

    fn lost_note(&self, y: i32) -> Result<(), String> {
        self.note(y, LOST_NOTE)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_stage_rewards_fit_with_their_icons() {
        let font = super::super::super::text::Type::new().unwrap();
        for scale in [0.82_f32, 1., 1.25, 1.75] {
            let measure = |text: &str, strong| {
                (font.measure(text, 12. * scale, strong).unwrap() / scale).ceil() as i32
            };
            for table in cheat::tables() {
                for (tier, tokens) in table.rewards.iter().enumerate() {
                    assert!(!tokens.is_empty());
                    let width = measure("Reward", false) + tokens.iter()
                        .map(|token| 12 + 20 + measure(&token.text, true)).sum::<i32>();
                    assert!(width <= BANNER_W - 20, "{} tier {tier}: {width} px", table.label);
                }
            }
        }
    }

    #[test]
    fn reset_message_uses_a_comma() {
        let with_expected = Reset { expected: Some(Action::Buy), actual: Action::Roll, start: Action::Lvl, missed: None };
        assert_eq!(reset_message(&with_expected), "Did Roll instead of Buy, sequence restarted");
        let without_expected = Reset { expected: None, actual: Action::Sell, start: Action::Buy, missed: None };
        assert_eq!(reset_message(&without_expected), "Did Sell, sequence restarted");
        assert_eq!(HOVER_NOTE, "Hover the augment to see your code");
        assert_eq!(LOST_HOVER_NOTE, "Lost track, hover the augment to see your code");
    }
}

const COMPLETE_MS_MS: f32 = cheat::COMPLETE_MS as f32;
