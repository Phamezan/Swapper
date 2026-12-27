use super::{reference::tone, *};
use super::super::shop::augment::{Card, Carry, REFERENCE_HEIGHT};

fn tier_chip(c: &Canvas, [x, y, w, h]: Box2, tier: &str, compact: bool) -> Result<(), String> {
    let k = if compact { h as f32 / 32. } else { h as f32 / 44. };
    let p = |n: i32| (n as f32 * k).round() as i32;
    let (left, split, label, size) = if compact { (7, 37, 15, 21) } else { (12, 52, 18, 27) };
    c.slab([x,y,w,h], p(5), RAIL, Some(LINE_3))?;
    c.label([x+p(left),y,p(split-left),h], "Tier", p(label).max(12), MUTED, false)?;
    c.text([x+p(split),y,w-p(split+left),h], tier, p(size).max(12), true, tone(tier), true)
}

pub(in super::super) fn item_choice_layer(s: &Surface, panel: &Panel, b: Bounds, grades: &[(Box2, String)]) -> Result<(), String> {
    unsafe { status(GdipGraphicsClear(s.graphics, 0))?; }
    let c = Canvas {
        surface: Target::Gdi(s), panel, hits: vec![], scale: 1., offset: 0, gutter: 0,
        height: b.height, focus: None, hover_index: None, scrollbar: None, picker_hits: None, clip_y: None, hover: None, drag: None, flyout: None, planner_traits: None,
    };
    for (rect, tier) in grades { tier_chip(&c, *rect, tier, true)?; }
    c.flush()
}

pub(in super::super) fn augment_layer(
    s: &Surface, panel: &Panel, game: Bounds, b: Bounds, cards: &[Option<Card>; 3], expanded: Option<usize>,
) -> Result<(), String> {
    unsafe { status(GdipGraphicsClear(s.graphics, 0))?; }
    let c = Canvas {
        surface: Target::Gdi(s), panel, hits: vec![], scale: 1., offset: 0, gutter: 0,
        height: b.height, focus: None, hover_index: None, scrollbar: None, picker_hits: None, clip_y: None, hover: None, drag: None, flyout: None, planner_traits: None,
    };
    let p = |n: i32| (n * game.height + REFERENCE_HEIGHT / 2) / REFERENCE_HEIGHT;
    let local = |[x,y,w,h]: Box2| [x + game.x - b.x, y + game.y - b.y, w, h];
    let tile = |[x,y,d,_]: Box2, carry: &Carry| -> Result<(), String> {
        c.slab([x,y,d,d], p(4), WELL, Some(LINE_2))?;
        c.icon([x+1,y+1,d-2,d-2], &carry.id)?;
        if let Some(tier) = &carry.tier {
            let w = p(22);
            let label = [x - p(3), y + d - p(17), w, p(18)];
            c.slab(label, p(3), RAIL, None)?;
            c.text(label, tier, p(16).max(12), true, tone(tier), true)?;
        }
        Ok(())
    };
    for (i, card) in cards.iter().enumerate() {
        let Some(card) = card else { continue };
        if let Some(tier) = card.grade.as_ref().filter(|_| expanded != Some(i)) {
            tier_chip(&c, local(card.chip), tier, false)?;
        }
        if card.carry.is_empty() { continue; }
        let [x,y,w,h] = local(card.strip);
        c.slab([x,y,w,h], p(5), RAIL, Some(if expanded == Some(i) { MUTED } else { LINE_3 }))?;
        let visible = card.carry.len().min(5);
        for (j, carry) in card.carry.iter().take(visible).enumerate() {
            tile([x+p(6 + j as i32*44),y+p(3),p(36),p(36)], carry)?;
        }
        let remaining = card.carry.len() - visible;
        if remaining > 0 {
            let start = x+p(9 + visible as i32*44);
            c.fill([start, y+p(6), 1, h-p(12)], LINE_2)?;
            c.text([start+1,y,x+w-start-1,h], &format!("+{remaining}"), p(19).max(12), true, INK, true)?;
        }
    }

    if let Some(card) = expanded.and_then(|i| cards[i].as_ref()) {
        let [x,y,w,h] = local(card.popup);
        let head = p(44);
        c.slab([x,y,w,h], p(6), BASE, Some(LINE_3))?;
        c.fill([x+1,y+1,w-2,head-1], RAISED)?;
        c.fill([x+1,y+head,w-2,1], LINE_2)?;
        let mut left = x+p(14);
        if let Some(tier) = &card.grade {
            c.label([left,y,p(36),head], "Tier", p(16).max(12), MUTED, false)?;
            c.text([left+p(34),y,p(28),head], tier, p(22), true, tone(tier), false)?;
            left += p(71);
            c.fill([left-p(8),y+p(10),1,head-p(20)], LINE_3)?;
        }
        let remaining = card.carry.len()-5;
        c.text([left,y,p(175),head], &format!("{remaining} more carries"), p(18).max(12), true, INK, false)?;
        let word = if card.guides == 1 { "guide" } else { "guides" };
        let summary = format!("{} carries in {} {word}", card.carry.len(), card.guides);
        let tw = c.font()?.width(&summary, p(16).max(12) as f32).map_err(|e| e.to_string())?.ceil() as i32;
        c.label([x+w-p(16)-tw,y,tw+p(8),head], &summary, p(16).max(12), MUTED, false)?;

        let rows = remaining.div_ceil(5) as i32;
        let row_h = (h-head-p(10))/rows;
        let col_w = (w-p(16))/5;
        let icon = p(46).min(row_h-p(23)).max(p(16));
        for (i, carry) in card.carry.iter().skip(5).enumerate() {
            let xx = x+p(8)+i as i32%5*col_w;
            let yy = y+head+p(8)+i as i32/5*row_h;
            tile([xx+(col_w-icon)/2,yy,icon,icon], carry)?;
            c.label([xx,yy+icon+p(2),col_w,p(20)], name(panel, &carry.id), p(16).max(12), INK, true)?;
        }
    }
    c.flush()
}
