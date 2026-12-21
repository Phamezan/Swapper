use super::*;

const ROLE_BADGE_ICON: Option<Glyph> = None;
const INACTIVE_TRAIT_RIM: u32 = 0xff6f6f79;
const INACTIVE_TRAIT_GLYPH: u32 = 0xff9a9aa4;

fn badge_pad(icon: Option<Glyph>, h: i32) -> i32 {
    if icon.is_some() { h + 2 } else { 6 }
}

pub(super) const REWARD_ICON: i32 = 34;
pub(super) const REWARD_GAP: i32 = 6;
pub(super) const REWARD_ROW_GAP: i32 = 6;

pub(super) fn icon_bleed(panel: &Panel, id: &str) -> bool {
    if panel.catalog.as_ref().is_some_and(|c| {
        c.assets.champions.contains_key(id) || c.assets.items.contains_key(id)
    }) {
        return true;
    }
    tools::DATA.art.get(id).is_some_and(|url| {
        url.contains("assets.tftacademy.com/champions/")
            || url.contains("assets.tftacademy.com/items/")
    })
}

pub(super) fn reward_badge(qty: Option<&str>) -> Option<String> {
    let raw = qty?.trim();
    if raw.is_empty() {
        return None;
    }
    if raw.ends_with('×') {
        return Some(raw.to_owned());
    }
    let bytes = raw.as_bytes();
    if bytes.len() >= 2
        && matches!(bytes[bytes.len() - 1], b'x' | b'X')
        && bytes[bytes.len() - 2].is_ascii_digit()
    {
        return Some(format!("{}×", &raw[..raw.len() - 1]));
    }
    if raw.ends_with(|c: char| c.is_ascii_digit()) {
        Some(format!("{raw}×"))
    } else {
        Some(raw.to_owned())
    }
}

pub(super) fn reward_tooltip(reward: &tools::Reward) -> String {
    let name = reward.name.trim();
    let Some(badge) = reward_badge(reward.qty.as_deref()) else {
        return name.to_owned();
    };
    if name.is_empty() {
        return badge;
    }
    let bare = reward
        .qty
        .as_deref()
        .unwrap_or("")
        .trim()
        .trim_end_matches(['×', 'x', 'X']);
    let has_prefix = !bare.is_empty()
        && name
            .strip_prefix(bare)
            .is_some_and(|rest| rest.starts_with([' ', '×', 'x', 'X']));
    if has_prefix {
        name.to_owned()
    } else {
        format!("{badge} {name}")
    }
}

pub(super) fn reward_row_height(row: &[(usize, i32, i32, i32)]) -> i32 {
    row.iter().map(|chip| chip.3).max().unwrap_or(REWARD_ICON)
}

pub(super) fn reward_rows_height(rows: &[Vec<(usize, i32, i32, i32)>]) -> i32 {
    rows.iter()
        .enumerate()
        .map(|(i, row)| reward_row_height(row) + if i > 0 { REWARD_ROW_GAP } else { 0 })
        .sum()
}

impl<'a> Canvas<'a> {
    pub(super) fn reward_token_size(
        &self,
        reward: &tools::Reward,
        max_w: i32,
    ) -> Result<(i32, i32, i32), String> {
        if reward.icon.as_deref().is_some_and(|id| !id.is_empty()) {
            if let Some(badge) = reward_badge(reward.qty.as_deref()) {
                let tw = self
                    .font()?
                    .width(&badge, self.px(12))
                    .map_err(|e| e.to_string())?;
                let pill = ((tw / self.scale).ceil() as i32 + 8).max(20);
                let w = REWARD_ICON.max(pill).min(max_w);
                return Ok((w, pill.min(w), REWARD_ICON));
            }
            return Ok((REWARD_ICON.min(max_w), 0, REWARD_ICON));
        }
        let label = reward_tooltip(reward);
        let tw = self
            .font()?
            .width(&label, self.px(13))
            .map_err(|e| e.to_string())?;
        let natural = (tw / self.scale).ceil() as i32;
        let w = (natural + 16).clamp(36, max_w);
        let h = if natural + 16 <= max_w {
            REWARD_ICON
        } else {
            let lines = self.wrap(&label, (w - 18).max(8), 13)?;
            (lines.len().max(1) as i32 * 18 + 8).max(REWARD_ICON)
        };
        Ok((w, 0, h))
    }

    pub(super) fn reward_token_rows(
        &self,
        rewards: &[tools::Reward],
        max_w: i32,
    ) -> Result<Vec<Vec<(usize, i32, i32, i32)>>, String> {
        self.reward_token_rows_gap(rewards, max_w, REWARD_GAP)
    }

    pub(super) fn reward_token_rows_gap(
        &self,
        rewards: &[tools::Reward],
        max_w: i32,
        gap: i32,
    ) -> Result<Vec<Vec<(usize, i32, i32, i32)>>, String> {
        let mut rows: Vec<Vec<(usize, i32, i32, i32)>> = Vec::new();
        let mut row: Vec<(usize, i32, i32, i32)> = Vec::new();
        let mut used = 0;
        for (i, reward) in rewards.iter().enumerate() {
            let (w, pill_w, h) = self.reward_token_size(reward, max_w)?;
            let next = if row.is_empty() {
                w
            } else {
                used + gap + w
            };
            if !row.is_empty() && next > max_w {
                rows.push(std::mem::take(&mut row));
                used = w;
            } else {
                used = next;
            }
            row.push((i, w, pill_w, h));
        }
        if !row.is_empty() {
            rows.push(row);
        }
        Ok(rows)
    }

    pub(super) fn reward_token(
        &mut self,
        x: i32,
        y: i32,
        w: i32,
        pill_w: i32,
        h: i32,
        reward: &tools::Reward,
    ) -> Result<(), String> {
        if let Some(id) = reward.icon.as_deref().filter(|id| !id.is_empty()) {
            let has_card = asset(self.panel, id).is_some()
                && self.panel.catalog.as_ref().is_some_and(|c| {
                    !c.assets.champions.contains_key(id) || c.shop_champion(id)
                });
            let b = [x, y, w, REWARD_ICON];
            let tip = reward_tooltip(reward);
            let hot = if has_card {
                self.hit(b, Detail(id.into()))
            } else if !tip.is_empty() {
                self.hit(b, Tool(tools::Edit::Reward(tip)))
            } else {
                false
            };
            let icon_b = [x, y, REWARD_ICON.min(w), REWARD_ICON];
            self.slab(icon_b, 4, DEEP_WELL, None)?;
            self.icon(icon_b, id)?;
            self.slab(icon_b, 4, 0, Some(if hot { SAGE } else { 0x28ffffff }))?;
            if let Some(badge) = reward_badge(reward.qty.as_deref()) {
                let pw = if pill_w > 0 {
                    pill_w.min(w)
                } else {
                    let tw = self
                        .font()?
                        .width(&badge, self.px(12))
                        .map_err(|e| e.to_string())?;
                    ((tw / self.scale).ceil() as i32 + 8).clamp(20, w)
                };
                let pill = [x + w - pw, y + REWARD_ICON - 16, pw, 16];
                self.slab(
                    pill,
                    4,
                    0xee0b0b0d,
                    Some(if hot { SAGE } else { 0x56ffffff }),
                )?;
                self.text(pill, &badge, 12, true, INK, true)?;
            }
            return Ok(());
        }
        let label = reward_tooltip(reward);
        let chip_h = if h <= REWARD_ICON { 26 } else { h };
        let chip = [x, y + (h - chip_h) / 2, w, chip_h];
        let hot = if !label.is_empty() {
            self.hit(chip, Tool(tools::Edit::Reward(label.clone())))
        } else {
            false
        };
        self.slab(
            chip,
            4,
            if hot { HOVER } else { WELL },
            Some(if hot { SAGE } else { 0x2cffffff }),
        )?;
        let box_w = (chip[2] - 12).max(8);
        let lines = if h > REWARD_ICON {
            self.wrap(&label, (chip[2] - 16).max(8), 13)?
        } else {
            vec![label]
        };
        let line_h = 18;
        let top = chip[1] + (chip[3] - lines.len().max(1) as i32 * line_h) / 2;
        for (i, line) in lines.iter().enumerate() {
            self.text(
                [chip[0] + 8, top + i as i32 * line_h, box_w, line_h],
                line,
                13,
                true,
                INK,
                false,
            )?;
        }
        Ok(())
    }

    /// R15-1 Obsidian Socket: uniform 28x28 recessed rounded-square well (5px radius)
    /// with edge-to-edge bleed for square art, 3px inset for transparent art, and optional 1.5px rarity rim.
    pub(super) fn icon_socket(
        &self,
        b: Box2,
        id: Option<&str>,
        tier: Option<u8>,
    ) -> Result<(), String> {
        self.socket(b, id, tier, Glyph::Gem)
    }

    fn socket(&self, b: Box2, id: Option<&str>, tier: Option<u8>, fallback: Glyph) -> Result<(), String> {
        const RADIUS: i32 = 5;
        self.slab(b, RADIUS, DEEP_WELL, None)?;
        if let Some(id) = id.filter(|id| !id.is_empty()) {
            if self.panel.icons.get(id).is_some_and(Option::is_some) {
                if icon_bleed(self.panel, id) {
                    self.clip_rounded(b, RADIUS, || self.icon(b, id))?;
                } else {
                    self.icon(inset(b, 3), id)?;
                }
            } else {
                let fallback_color = match tier {
                    Some(2) => 0xffe8c25a,
                    Some(3) => 0xffdf96ff,
                    _ => MUTED,
                };
                self.glyph(inset(b, 5), Glyph::Gem, fallback_color)?;
            }
        } else if fallback == Glyph::Brand {
            self.fill([b[0]+4, b[1]+1, b[2]-8, 1], HIGHLIGHT)?;
            self.glyph(inset(b, 6), fallback, INK)?;
        } else {
            self.glyph(inset(b, 5), fallback, MUTED)?;
        }
        let r = self.rect(b);
        let rad = RADIUS as f32 * self.scale;
        let stroke = |w: f32| {
            let hw = w * 0.5;
            RectF {
                X: r.X + hw,
                Y: r.Y + hw,
                Width: (r.Width - w).max(1.),
                Height: (r.Height - w).max(1.),
            }
        };
        match tier {
            Some(1) => {
                let w = 1.5 * self.scale;
                self.rounded(stroke(w), (rad - w * 0.5).max(1.), 0, Some((0xffb9c3cc, w)))
            }
            Some(2) => {
                let w = 1.5 * self.scale;
                self.rounded(stroke(w), (rad - w * 0.5).max(1.), 0, Some((0xffe8c25a, w)))
            }
            Some(3) => {
                let w = 1.5 * self.scale;
                self.rounded_gradient_edge(
                    stroke(w),
                    (rad - w * 0.5).max(1.),
                    0xffdf96ff,
                    0xff8fd0e6,
                    w,
                )
            }
            _ => {
                let w = self.scale.max(1.);
                self.rounded(stroke(w), (rad - w * 0.5).max(1.), 0, Some((LINE_2, w)))
            }
        }
    }

    pub(super) fn badge_width(&self, label: &str, icon: Option<Glyph>, max: i32, h: i32) -> Result<i32, String> {
        let pad = badge_pad(icon, h);
        let text = self.font()?.width(label, self.px(12)).map_err(|e| e.to_string())?;
        Ok(((text / self.scale).ceil() as i32 + pad + 7).min(max))
    }

    pub(super) fn badge(&self, [x,y,max,h]: Box2, label: &str, icon: Option<Glyph>, color: u32) -> Result<i32, String> {
        let pad = badge_pad(icon, h);
        let w = self.badge_width(label, icon, max, h)?;
        self.slab([x,y,w,h], 4, (color & 0xffffff) | 0x1c000000, None)?;
        if let Some(icon) = icon {
            self.glyph([x+4,y+3,h-6,h-6], icon, color)?;
        }
        self.text([x+pad,y,w-pad-3,h], label, 12, true, color, false)?;
        Ok(w)
    }

    pub(super) fn comp_badge(&self, b: Box2, comp: &Comp) -> Result<(), String> {
        let color = reference::tone(comp.tier.as_deref().unwrap_or("X"));
        if let Some(style) = comp.style.as_deref().filter(|s| !s.trim().is_empty()) {
            self.badge(b, style, Some(Glyph::Chart), color)?;
        } else {
            self.badge(b, &format!("{} units", comp.units.iter().filter(|u| self.panel.playable(&u.api_name)).count()), Some(Glyph::Group), color)?;
        }
        Ok(())
    }

    pub(super) fn gold_badge(&self, x: i32, y: i32, cost: u8) -> Result<i32, String> {
        self.badge([x,y,82,22], &format!("{cost} gold"), Some(Glyph::Coin), cost_color(cost as usize))
    }

    pub(super) fn unit_badges(&self, x: i32, y: i32, id: &str, role: Option<&str>, stars: Option<u8>) -> Result<(), String> {
        let mut left = x;
        if let Some(role) = role.filter(|r| !r.is_empty()) {
            left += self.badge([left,y,154,22], role, ROLE_BADGE_ICON, INK)? + 6;
        }
        if let Some(&cost) = self.panel.catalog.as_ref().and_then(|c| c.assets.champion_costs.get(id)) {
            left += self.gold_badge(left, y, cost)? + 6;
        }
        if let Some(n) = stars {
            self.badge([left,y,42,22], &n.to_string(), Some(Glyph::Star), GOLD)?;
        }
        Ok(())
    }

    pub(super) fn plan_trait_chip(
        &self,
        b: Box2,
        id: &str,
        label: &str,
        row: &planner::TraitRow,
        hot: bool,
    ) -> Result<(), String> {
        const HOVER_EDGE: u32 = 0x66ffffff;
        const INACTIVE_FILL: u32 = 0x0effffff;
        const PRISMATIC: [u32; 2] = [0xffff91d8, 0xff71d4ff];
        let [x, y, w, h] = b;
        let active = row.rank > 0;
        let tone = if active { planner::metal_tone(row.color) } else { None };
        let fill = match tone {
            Some(6) => (mix_rgb(PRISMATIC[0], PRISMATIC[1], 128) & 0x00ffffff) | 0x3d000000,
            Some(_) => (row.color & 0x00ffffff) | 0x3d000000,
            None => INACTIVE_FILL,
        };
        self.slab(b, 4, fill, hot.then_some(HOVER_EDGE))?;
        let hex = [x + 4, y + (h - 21) / 2, 19, 21];
        let icon = 14;
        let icon_box = [
            hex[0] + (hex[2] - icon) / 2,
            hex[1] + (hex[3] - icon) / 2,
            icon,
            icon,
        ];
        match tone {
            Some(tone) => {
                self.metal_hex(hex, tone)?;
                self.icon_tinted(icon_box, id, RAIL)?;
            }
            None => {
                self.polygon(self.rect(hex), INACTIVE_TRAIT_RIM)?;
                self.icon_tinted(icon_box, id, INACTIVE_TRAIT_GLYPH)?;
            }
        }
        let count = row.count.to_string();
        let next = row.next.map(|n| format!("/{n}"));
        let count_w = self.measure_text(&count, 13, active)?;
        let next_w = match &next {
            Some(text) => self.measure_text(text, 12, false)?,
            None => 0,
        };
        let right = x + w - 6;
        let cluster_left = right - count_w - next_w;
        let name_x = hex[0] + hex[2] + 5;
        let name_w = cluster_left - name_x - 4;
        if name_w > 0 {
            self.text(
                [name_x, y, name_w, h],
                label,
                13,
                active,
                if active { INK } else { MUTED },
                false,
            )?;
        }
        let ink = if active { INK } else { MUTED };
        self.text([cluster_left, y, count_w + 1, h], &count, 13, active, ink, false)?;
        if let Some(text) = &next {
            let quiet = if active { MUTED } else { TEXT_3 };
            self.text(
                [cluster_left + count_w, y, next_w + 1, h],
                text,
                12,
                false,
                quiet,
                false,
            )?;
        }
        Ok(())
    }

    pub(super) fn trait_chip(&self, b: Box2, id: &str, name: &str, count: Option<&str>, color: u32, hot: bool) -> Result<(), String> {
        let [x,y,w,h] = b;
        self.slab(b, 4, WELL, hot.then_some(SAGE))?;
        let count = count.filter(|c| !c.is_empty());
        let compact = count.is_some() && w < 38;
        let (hex_w, hex_h) = if compact && count.is_some_and(|c| c.len() > 1) { (16, 18) } else { (18, 20) };
        let hex = [x + 2, y + (h - hex_h) / 2, hex_w, hex_h];
        let tone = planner::metal_tone(color);
        match tone {
            Some(tone) => self.metal_hex(hex, tone)?,
            None => self.polygon(self.rect(hex), INACTIVE_TRAIT_RIM)?,
        }
        self.polygon(self.rect(inset(hex, 1)), DEEP_WELL)?;
        let glyph = if tone.is_some() { INK } else { INACTIVE_TRAIT_GLYPH };
        let icon = 14;
        self.icon_tinted(
            [hex[0] + (hex_w - icon) / 2, hex[1] + (hex_h - icon) / 2, icon, icon],
            id,
            glyph,
        )?;
        let gap = if compact && count.is_some_and(|c| c.len() > 1) { 1 } else { 2 };
        let start = hex[0] - x + hex_w + gap;
        let avail = w - start;
        if avail <= 0 { return Ok(()); }
        let width = |text: &str, size: i32| -> Result<i32, String> {
            Ok((self.font()?.width(text, self.px(size)).map_err(|e| e.to_string())? / self.scale).ceil() as i32)
        };
        let truncate = |text: &str, size: i32| -> Result<Option<String>, String> {
            if text.is_empty() { return Ok(None); }
            if width(text, size)? <= avail { return Ok(Some(text.to_owned())); }
            let mut chars: Vec<char> = text.chars().collect();
            while !chars.is_empty() {
                chars.pop();
                let candidate = format!("{}…", chars.iter().collect::<String>());
                if width(&candidate, size)? <= avail {
                    return Ok(Some(candidate));
                }
            }
            Ok(None)
        };
        let (label, size) = if let Some(count) = count {
            let combined = if name.is_empty() { count.to_owned() } else { format!("{name} {count}") };
            if width(&combined, 12)? <= avail {
                (Some(combined), 12)
            } else {
                let fitted = [14, 12, 11].into_iter().find_map(|size| {
                    width(count, size).ok().filter(|&tw| tw <= avail).map(|_| (count.to_owned(), size))
                }).or(truncate(count, 11)?.map(|t| (t, 11)));
                fitted.map_or((None, 12), |(t, size)| (Some(t), size))
            }
        } else if let Some(text) = truncate(name, 12)? {
            (Some(text), 12)
        } else {
            (None, 12)
        };
        let Some(label) = label else { return Ok(()); };
        self.text([x+start,y,w-start,h], &label, size, true, INK, true)
    }

    pub(super) fn trait_labels(&self, id: &str, width: i32) -> Result<Vec<(&'a str, i32)>, String> {
        let mut labels = Vec::new();
        if let Some(traits) = self.panel.catalog.as_ref().and_then(|c| c.champion_traits.get(id)) {
            for key in traits.keys() {
                let w = self.font()?.width(name(self.panel, key), self.px(12)).map_err(|e| e.to_string())?;
                labels.push((key.as_str(), (26 + (w / self.scale).ceil() as i32).min(width)));
            }
        }
        Ok(labels)
    }

    pub(super) fn footer_hint(&self, [x,y,w,h]: Box2, hint: &str) -> Result<(), String> {
        self.glyph([x,y+(h-16)/2,16,16], Glyph::Mouse, MUTED)?;
        self.label([x+22,y,w-22,h], hint, 12, MUTED, false)
    }

    fn brand_tile(&self, b: Box2, hot: bool) -> Result<(), String> {
        let fill = if hot {
            mix_rgb(SAGE, BRAND_INK, 41)
        } else {
            mix_rgb(BRAND_INK, RAISED, 224)
        };
        let rim = if hot {
            SAGE
        } else {
            mix_rgb(SAGE, DEEP_WELL, 133)
        };
        self.slab(b, 6, fill, Some(rim))?;
        self.fill([b[0] + 5, b[1] + 1, b[2] - 10, 1], HIGHLIGHT)?;
        self.glyph(inset(b, 5), Glyph::Brand, SAGE)
    }

    fn corner_pip(&self, b: Box2, glyph: Glyph, inside: bool) -> Result<(), String> {
        let pip = if inside {
            [b[0] + b[2] - 11, b[1] + b[3] - 11, 13, 13]
        } else {
            [b[0] + b[2] - 9, b[1] + b[3] - 9, 13, 13]
        };
        self.slab(pip, 3, WELL, Some(SAGE))?;
        self.glyph(inset(pip, 2), glyph, SAGE)
    }

    pub(super) fn puck(&mut self) -> Result<(), String> {
        let expanded = self.hover == Some(ToggleMini) || self.gutter > 0;
        let w = if expanded { PUCK_HOVER } else { PUCK_IDLE };
        let b = [0, 0, w, PUCK_HEIGHT];
        let _ = self.hit(b, ToggleMini);
        if expanded {
            self.pane(b, 8, BASE, Some(SAGE))?;
            // 6-dot drag grip on the left (2 cols x 3 rows).
            for row in 0..3 {
                for col in 0..2 {
                    self.fill([7 + col * 5, 11 + row * 5, 2, 2], TEXT_3)?;
                }
            }
            let tile = [20, 4, 28, 28];
            self.brand_tile(tile, true)?;
            self.corner_pip(tile, Glyph::Next, true)?;
            let tip_w = PUCK_TIP_W;
            let tip_x = if self.offset > 0 { w - tip_w } else { 0 };
            let tip = [tip_x, PUCK_HEIGHT + 6, tip_w, 26];
            self.slab(tip, 6, RAIL, Some(LINE_2))?;
            self.text(
                [tip[0] + 8, tip[1], tip[2] - 16, tip[3]],
                "Click restore bar. Drag grip to move",
                12,
                false,
                MUTED,
                true,
            )?;
        } else {
            self.pane(b, 8, (DEEP_WELL & 0x00ff_ffff) | 0xc200_0000, Some(LINE_3))?;
            self.brand_tile([4, 4, 28, 28], false)?;
        }
        Ok(())
    }

    pub(super) fn dock(&mut self) -> Result<(), String> {
        let p = self.panel;
        let width = p.width();
        let b = [1, 1, width - 2, self.height - 2];
        self.pane(b, 8, 0xff101119, Some(0xff50606b))?;
        self.pane([2, 2, width - 4, BAR - 3], 7, BASE, None)?;
        self.pane([2, 34, width - 4, BAR - 10], 0, BASE, None)?;
        let brand_box = [8, 8, 28, 28];
        let brand_hot = self.hit(brand_box, ToggleMini);
        self.brand_tile(brand_box, brand_hot)?;
        if brand_hot {
            self.corner_pip(brand_box, Glyph::Back, false)?;
        }
        self.slab([43, 2, width - 48, 40], 6, DEEP_WELL, Some(LINE_1))?;
        self.fill([48, 3, width - 58, 1], 0x99000000)?;

        // Round shared boundaries to distribute fractional pixels across visible keys.
        let pitch = (width - 52) as f32 / Tab::enabled(p.settings).count() as f32;
        let edge = |i: f32| 46 + (pitch * i).round() as i32;
        let key = |i: usize| [edge(i as f32), 5, edge(i as f32 + 1.) - edge(i as f32) - 2, 34];
        let selected = Tab::enabled(p.settings).position(|t| t == p.tab).unwrap_or(0);
        let [x, y, w, h] = key(selected);
        #[cfg(feature = "d2d")]
        let x = match self.surface {
            Target::Gpu(g) => edge(g.tab_position()),
            _ => x,
        };
        for (i, tab) in Tab::enabled(p.settings).enumerate() {
            let b = key(i);
            if self.hit(b, Open(tab)) && tab != p.tab {
                self.slab(b, 4, RAISED, None)?;
            }
        }
        self.slab([x, y+1, w, h], 4, 0x8c000000, None)?;
        self.slab([x, y, w, h], 4, WELL, None)?;
        self.fill([x+3, y, w-6, 1], HIGHLIGHT)?;
        self.fill([x+12, y+h-2, w-24, 2], SAGE)?;
        for (i, tab) in Tab::enabled(p.settings).enumerate() {
            let [x, y, w, _] = key(i);
            let on = tab == p.tab;
            let color = if on || self.hover.as_ref() == Some(&Open(tab)) { INK } else { TEXT_3 };
            let glyph = match tab {
                Tab::Plan => Glyph::Hexes,
                Tab::Comps => Glyph::ShieldS,
                Tab::Items => Glyph::Sword,
                Tab::Augments => Glyph::Cards,
                Tab::Explorer => Glyph::Bars,
                Tab::Tools => Glyph::Die,
            };
            let label = if tab == Tab::Explorer { "Stats" } else { tab.title() };
            self.glyph([x+(w-15)/2, y, 15, 15], glyph, if on { SAGE } else { color })?;
            self.text([x, y+17, w, 13], label, 12, true, color, true)?;
        }
        self.fill([2, BAR-1, width - 4, 1], LINE_2)?;
        Ok(())
    }

    pub(super) fn dock_hint(&mut self) -> Result<(), String> {
        let Some((anchor, action)) = self.anchor().cloned() else {
            return Ok(());
        };
        match &action {
            Tool(tools::Edit::Reward(label)) if !label.is_empty() => {
                let p = self.panel;
                let text_w = self.font()?.measure(label, self.px(13), false).map_err(|e| e.to_string())?;
                let w = ((text_w / self.scale).ceil() as i32 + 28).clamp(84, 280);
                let lines = self.wrap(label, w - 22, 13)?;
                let count = lines.len().max(1) as i32;
                let h = (count * 18 + 14).max(32);
                let b = cards::flyout(anchor, p.width(), self.height, self.offset, self.gutter, w, h);
                self.flush()?;
                self.popover(b, WELL, LINE)?;
                cards::record_flyout(&mut self.flyout, anchor, b, Some(action.clone()));
                self.fill([b[0] + 8, b[1], b[2] - 16, 2], SAGE)?;
                let top = b[1] + (b[3] - count * 18) / 2;
                for (j, line) in lines.iter().enumerate() {
                    self.text([b[0] + 10, top + j as i32 * 18, b[2] - 20, 18], line, 13, true, INK, true)?;
                }
                Ok(())
            }
            ToggleMini => {
                let p = self.panel;
                let label = "Shrink to icon. Drag bar to move";
                let tip_w = 216;
                let x = anchor[0].clamp(8, (p.width() - tip_w - 8).max(8));
                let y = if anchor[1] < BAR {
                    BAR + 4
                } else {
                    (anchor[1] - 30).max(4)
                };
                self.flush()?;
                self.slab([x, y, tip_w, 26], 6, RAIL, Some(LINE_2))?;
                self.text([x + 8, y, tip_w - 16, 26], label, 12, false, MUTED, true)
            }
            Explore(stats::Edit::Stars(..) | stats::Edit::LevelStep(..) | stats::Edit::Sort(_)) => {
                let p = self.panel;
                let label = match &action {
                    Explore(stats::Edit::Sort(column)) => column.tip(),
                    _ => "Click: exact, again: minimum, again: any",
                };
                let tip_w = (self.font()?.measure(label, self.px(12), false).map_err(|e| e.to_string())? / self.scale).ceil() as i32 + 22;
                let x = anchor[0].clamp(8, (p.width() - tip_w - 8).max(8));
                let y = if anchor[1] < BAR {
                    BAR + 4
                } else {
                    (anchor[1] - 30).max(4)
                };
                self.flush()?;
                self.slab([x, y, tip_w, 26], 6, RAIL, Some(LINE_2))?;
                self.text([x + 8, y, tip_w - 16, 26], label, 12, false, MUTED, true)
            }
            // The Date cell's label stays Date; its patch-coverage note is the tooltip.
            Explore(stats::Edit::Pick(stats::Picker::Days)) => {
                let p = self.panel;
                let s = &p.stats;
                let now = s.result.as_ref().and_then(|r| r.as_ref().ok()).map(|r| r.fetched_at as i64)
                    .filter(|&t| t > 0).unwrap_or_else(|| chrono::Utc::now().timestamp());
                let Some(label) = s.date_note(now) else { return Ok(()); };
                let tip_w = (self.font()?.measure(&label, self.px(12), false).map_err(|e| e.to_string())? / self.scale).ceil() as i32 + 22;
                let x = anchor[0].clamp(8, (p.width() - tip_w - 8).max(8));
                let y = if anchor[1] < BAR {
                    BAR + 4
                } else {
                    (anchor[1] - 30).max(4)
                };
                self.flush()?;
                self.slab([x, y, tip_w, 26], 6, RAIL, Some(LINE_2))?;
                self.text([x + 8, y, tip_w - 16, 26], &label, 12, false, MUTED, true)
            }
            // Like ItemFamilyChips in src/full-app/tft/TftExplorerAnswer.tsx, only named families have tips.
            Explore(stats::Edit::ItemFilter(kind, _)) if *kind != stats::ItemType::All => {
                let p = self.panel;
                let label = kind.label().to_owned();
                let tip_w = 160;
                let x = anchor[0].clamp(8, (p.width() - tip_w - 8).max(8));
                let y = if anchor[1] < BAR {
                    BAR + 4
                } else {
                    (anchor[1] - 30).max(4)
                };
                self.flush()?;
                self.slab([x, y, tip_w, 26], 6, RAIL, Some(LINE_2))?;
                self.text([x + 8, y, tip_w - 16, 26], &label, 12, false, MUTED, true)
            }
            _ => Ok(()),
        }
    }

    pub(super) fn wash(&self, b: Box2, from: u32, to: u32, horizontal: bool) -> Result<(), String> {
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            return g.gradient(self.rect(b), from, to, horizontal);
        }
        let _ = (to, horizontal);
        self.fill(b, from)
    }

    fn control(&mut self, b: Box2, a: Action) -> Result<bool, String> {
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            g.feedback(self.rect(b), &a)?;
        }
        Ok(self.hit(b, a))
    }

    pub(super) fn choice(&mut self, b: Box2, label: &str, a: Action, on: bool, ink: u32) -> Result<(), String> {
        self.slab(b, 2, if on { SAGE } else { 0x09ffffff }, Some(0x24ffffff))?;
        self.control(b, a)?;
        self.text(b, label, 13, true, if on { RAIL } else { ink }, true)
    }

    pub(super) fn segment(&mut self, b: Box2, t: &str, a: Action, on: bool) -> Result<(), String> {
        let hot = self.control(b, a)?;
        if on {
            self.fill([b[0]+3, b[1]+b[3]-2, b[2]-6, 2], SAGE)?;
        }
        self.text(b, t, 13, on, if on { SAGE } else if hot { INK } else { MUTED }, true)
    }

    pub(super) fn switch_cell(&mut self, b: Box2, a: Action, on: bool) -> Result<(), String> {
        self.slab(b, 2, if on { 0x20ffffff } else { 0 }, Some(LINE))?;
        self.control(b, a)?;
        Ok(())
    }

    pub(super) fn filter_chip(&mut self, b: Box2, t: &str, a: Action, color: Option<u32>, on: bool) -> Result<(), String> {
        let fill = color.map_or(if on { 0x20ffffff } else { 0x10ffffff }, |c| {
            (c & 0xffffff) | if on { 0x47000000 } else { 0x28000000 }
        });
        self.slab(b, 3, fill, on.then_some(color.unwrap_or(0x66ffffff)))?;
        let hot = self.control(b, a)?;
        let ink = color.unwrap_or(if hot || on { INK } else { MUTED });
        self.text(b, t, 13, true, ink, true)
    }

    /// Square loot-asset icon toggle (Comps item-start families, Items tier filter).
    pub(super) fn icon_toggle(&mut self, b: Box2, icon: &str, a: Action, selected: bool) -> Result<(), String> {
        let hot = self.hover.as_ref() == Some(&a);
        self.slab(
            b,
            3,
            if selected { SAGE_FILL } else if hot { HOVER } else { RAIL },
            Some(if selected || hot { SAGE } else { LINE }),
        )?;
        self.control(b, a)?;
        self.icon(inset(b, 3), icon)
    }

    /// Pattern B orb art chip: neutral deep-well idle, raised hover, sage-framed active with bottom bar.
    pub(super) fn selector_chip(
        &mut self,
        b: Box2,
        icon: Option<&str>,
        label: &str,
        a: Action,
        selected: bool,
    ) -> Result<(), String> {
        let hot = self.control(b, a)?;
        let (fill, border, ink) = if selected {
            (WELL, SAGE, SAGE)
        } else if hot {
            (HOVER, 0x2effffff, INK)
        } else {
            (DEEP_WELL, 0x1cffffff, MUTED)
        };
        self.slab(b, 4, fill, Some(border))?;
        if selected {
            self.fill([b[0] + 1, b[1] + b[3] - 2, b[2] - 2, 2], SAGE)?;
        }
        if let Some(id) = icon.filter(|id| !id.is_empty()) {
            let icon_sz = 20;
            let gap = 5;
            let tw = (self
                .font()?
                .width(label, self.px(12))
                .map_err(|e| e.to_string())?
                / self.scale)
                .ceil() as i32;
            let total = (icon_sz + gap + tw).min(b[2] - 8);
            let ix = b[0] + (b[2] - total) / 2;
            self.icon([ix, b[1] + (b[3] - icon_sz) / 2, icon_sz, icon_sz], id)?;
            let tx = ix + icon_sz + gap;
            let max_tw = (b[0] + b[2] - tx - 4).max(8);
            self.text([tx, b[1], max_tw, b[3]], label, 12, true, ink, false)
        } else {
            self.text(b, label, 12, true, ink, true)
        }
    }

    /// Pattern B stage pill: neutral deep-well idle, raised hover, sage-tinted active.
    pub(super) fn stage_pill(
        &mut self,
        b: Box2,
        label: &str,
        a: Action,
        selected: bool,
    ) -> Result<(), String> {
        let hot = self.control(b, a)?;
        let (fill, border, ink) = if selected {
            (SAGE_FILL, 0x73c5e39e, SAGE)
        } else if hot {
            (HOVER, 0x2effffff, INK)
        } else {
            (DEEP_WELL, 0x14ffffff, MUTED)
        };
        self.slab(b, 4, fill, Some(border))?;
        self.text(b, label, 12, selected, ink, true)
    }

    pub(super) fn action(&mut self, b: Box2, g: Glyph, a: Action) -> Result<(), String> {
        let hot = self.control(b, a)?;
        if hot {
            self.pane(b, 4, HOVER, None)?;
        }
        self.glyph(inset(b, 7), g, if hot { SAGE } else { INK })
    }
    pub(super) fn button(&mut self, b: Box2, t: &str, a: Action, on: bool) -> Result<(), String> {
        let hot = self.hit(b, a.clone());
        self.pane(
            b,
            4,
            if hot {
                HOVER
            } else if on {
                WELL
            } else {
                BASE
            },
            Some(LINE),
        )?;
        if on {
            self.fill([b[0] + 1, b[1] + b[3] - 2, b[2] - 2, 2], SAGE)?;
        }
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            g.feedback(self.rect(b), &a)?;
        }
        self.label(b, t, if b[3] < 30 { 12 } else { 14 }, if on { SAGE } else { INK }, true)
    }
    pub(super) fn search(&mut self, y: i32, width: i32) -> Result<(), String> {
        self.search_at([self.panel.width() - width - 13, y, width, 32])
    }
    pub(super) fn search_at(&mut self, b: Box2) -> Result<(), String> {
        let p = self.panel;
        let hint = match p.tab {
            Tab::Plan if p.item_slot.is_some() => "Find item",
            Tab::Plan => "Highlight unit or trait",
            Tab::Comps => "Find a comp, unit or trait",
            Tab::Items => "Find item",
            Tab::Explorer if p.stats.question.is_empty() => {
                if b[2] < 220 { "Search" } else { "Find a unit, trait, item or level" }
            }
            Tab::Explorer => match &p.stats.picker {
                Some(stats::Picker::ReplaceUnit(_)) => "Find champion",
                Some(stats::Picker::Item(_) | stats::Picker::ExcludedItem(_)) => "Find item",
                _ => "Search results",
            },
            Tab::Tools if p.tools.sheet == Some(tools::TECH_VAULT) => "Find a tip",
            Tab::Tools if p.tools.sheet.is_some_and(|i| i != tools::TECH_VAULT && tools::DATA.sheets[i].id == "smeech-unlock") => "Find a unit or trait",
            Tab::Tools => "Search tools",
            Tab::Augments => "Search augments",
        };
        self.search_field(b, Search, hint, true)
    }

    pub(super) fn search_field(&mut self, b: Box2, action: Action, hint: &str, owns_query: bool) -> Result<(), String> {
        let p = self.panel;
        let query = if owns_query { p.query.as_str() } else { "" };
        let focused = owns_query && p.search;
        let failed = owns_query && p.search_failed;
        let [_, y, width, _] = b;
        let hot = self.hit(b, action);
        let clear = (!query.is_empty() && width >= 96)
            .then_some([b[0] + width - 28, y + 4, 24, 24]);
        let clear_hot = clear.is_some_and(|box2| self.hit(box2, ClearSearch));
        let edge = if hot || clear_hot || focused { SAGE } else { LINE };
        if p.tab == Tab::Explorer {
            self.fill([b[0], b[1] + b[3] - 1, width, 1], edge)?;
        } else {
            self.pane(b, 4, RAIL, Some(edge))?;
        }
        self.glyph([b[0] + 7, y + 7, 18, 18], Glyph::Glass, MUTED)?;
        let text_w = if clear.is_some() { width - 60 } else { width - 34 };
        let selected = focused && p.search_selected && !query.is_empty() && !failed;
        if selected {
            let query_w = self
                .font()?
                .measure(query, self.px(13), false)
                .map_err(|e| e.to_string())?;
            let sel_w = ((query_w / self.scale).ceil() as i32 + 4).clamp(6, text_w + 2);
            self.slab([b[0] + 28, y + 6, sel_w, 20], 3, 0x52c5e39e, None)?;
        }
        let text = if failed {
            "Keys unavailable".into()
        } else if selected {
            query.to_owned()
        } else if focused {
            format!("{}|", query)
        } else if query.is_empty() {
            hint.into()
        } else {
            query.to_owned()
        };
        let mut visible = text.as_str();
        if focused && !failed {
            while !visible.is_empty() && self.font()?.measure(visible, self.px(13), false)
                .map_err(|e| e.to_string())? > (text_w-3) as f32 * self.scale {
                visible = &visible[visible.chars().next().unwrap().len_utf8()..];
            }
        }
        self.label(
            [b[0] + 30, y, text_w, 32],
            visible,
            13,
            if query.is_empty() && !focused {
                MUTED
            } else {
                INK
            },
            false,
        )?;
        if let Some(cb) = clear {
            if clear_hot {
                self.slab(cb, 3, HOVER, None)?;
            }
            #[cfg(feature = "d2d")]
            if let Target::Gpu(g) = self.surface {
                g.feedback(self.rect(cb), &ClearSearch)?;
            }
            self.glyph(inset(cb, 6), Glyph::Cross, if clear_hot { SAGE } else { MUTED })?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn role_badge_has_no_glyph() {
        assert_eq!(ROLE_BADGE_ICON, None);
        assert_eq!(badge_pad(ROLE_BADGE_ICON, 22), 6);
        assert_eq!(badge_pad(Some(Glyph::Wand), 22), 24);
    }

    #[test]
    fn trait_chip_recovers_caller_metal_tone() {
        for tone in [1, 3, 4, 5, 6] {
            assert_eq!(planner::metal_tone(planner::metal(tone).1), Some(tone));
        }
        assert_eq!(planner::metal_tone(TEXT_3), None);
    }

    #[test]
    fn reward_badges_and_tooltips_format_cleanly() {
        assert_eq!(reward_badge(None), None);
        assert_eq!(reward_badge(Some("")), None);
        assert_eq!(reward_badge(Some("  ")), None);
        assert_eq!(reward_badge(Some("30")), Some("30×".into()));
        assert_eq!(reward_badge(Some("2")), Some("2×".into()));
        assert_eq!(reward_badge(Some("4–6")), Some("4–6×".into()));
        assert_eq!(reward_badge(Some("30×")), Some("30×".into()));
        assert_eq!(reward_badge(Some("2x")), Some("2×".into()));
        assert_eq!(reward_badge(Some("2★")), Some("2★".into()));

        assert_eq!(
            reward_tooltip(&tools::Reward {
                icon: Some("assistgivegold".into()),
                qty: Some("30".into()),
                name: "Gold".into(),
            }),
            "30× Gold"
        );
        assert_eq!(
            reward_tooltip(&tools::Reward {
                icon: Some("assistgivegold".into()),
                qty: Some("30".into()),
                name: "30 gold".into(),
            }),
            "30 gold"
        );
        assert_eq!(
            reward_tooltip(&tools::Reward {
                icon: None,
                qty: None,
                name: "+250 HP per unit".into(),
            }),
            "+250 HP per unit"
        );
    }

    #[test]
    fn icon_socket_bleed_matches_square_vs_transparent_art() {
        let p = Panel::default();
        for id in [
            "DA_19_Ahri",
            "DA_SteadfastHeart",
            "DA_TrueDamage19_Emblem",
            "DA_MissFortune19",
            "DA_Malzahar19",
        ] {
            assert!(icon_bleed(&p, id), "{id} should bleed edge-to-edge");
        }
        for id in [
            "reroll_default",
            "boost_default",
            "prismaticdestiny_iii",
            "loot-orb-unreal-prismatic",
            "loot-orb-unreal-blue",
            "doubleup_assistarmory_champ_1c",
            "DA_GoldenEgg",
            "DA_CheatCodeGold",
            "DA_Expedition",
            "DA_19_KDAPrismaticTour",
        ] {
            assert!(!icon_bleed(&p, id), "{id} should inset 3px");
        }
    }
}
