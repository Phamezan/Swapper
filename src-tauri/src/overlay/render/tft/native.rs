//! GDI+ typography and line icons for the native TFT panel.
use super::{paint::Canvas, *};

pub(super) enum Glyph {
    Brand,
    Team,
    Pin,
    Star,
    Bag,
    Clock,
    Glass,
    Trash,
    Up,
    Down,
    Cross,
    Check,
    Gem,
    Back,
    Next,
}

impl Canvas<'_> {
    pub(super) fn glyph(&self, [x, y, w, h]: Box2, kind: Glyph, color: u32) -> Result<(), String> {
        use Glyph::*;
        let d = w.min(h);
        let point = |u: i32, v: i32| PointF {
            X: ((x + (w - d) / 2) as f32 + u as f32 * d as f32 / 24.) * self.scale,
            Y: ((y + (h - d) / 2) as f32 + v as f32 * d as f32 / 24.) * self.scale,
        };
        let paths: &[&[(i32, i32)]] = match kind {
            Brand => &[&[(4, 9), (19, 9), (15, 5)], &[(20, 15), (5, 15), (9, 19)]],
            Team => &[
                &[(2, 5), (7, 2), (12, 5), (12, 11), (7, 14), (2, 11), (2, 5)],
                &[(12, 5), (17, 2), (22, 5), (22, 11), (17, 14), (12, 11)],
                &[(7, 14), (7, 19), (12, 22), (17, 19), (17, 14)],
            ],
            Pin => &[
                &[
                    (7, 3),
                    (17, 3),
                    (16, 10),
                    (20, 14),
                    (20, 15),
                    (4, 15),
                    (4, 14),
                    (8, 10),
                    (7, 3),
                ],
                &[(12, 15), (12, 22)],
            ],
            Star => &[&[
                (12, 2),
                (15, 9),
                (22, 10),
                (17, 15),
                (18, 22),
                (12, 18),
                (6, 22),
                (7, 15),
                (2, 10),
                (9, 9),
                (12, 2),
            ]],
            Bag => &[
                &[(3, 7), (21, 7), (19, 21), (5, 21), (3, 7)],
                &[(8, 10), (8, 5), (10, 3), (14, 3), (16, 5), (16, 10)],
            ],
            Clock => &[&[(12, 6), (12, 12), (16, 14)]],
            Glass => &[&[(15, 15), (21, 21)]],
            Trash => &[
                &[(3, 6), (21, 6)],
                &[(9, 3), (15, 3)],
                &[(6, 6), (7, 21), (17, 21), (18, 6)],
                &[(10, 10), (10, 17)],
                &[(14, 10), (14, 17)],
            ],
            Up => &[&[(5, 15), (12, 8), (19, 15)]],
            Down => &[&[(5, 9), (12, 16), (19, 9)]],
            Cross => &[&[(5, 5), (19, 19)], &[(5, 19), (19, 5)]],
            Check => &[&[(4, 12), (9, 17), (20, 6)]],
            Gem => &[
                &[
                    (12, 2),
                    (21, 7),
                    (21, 17),
                    (12, 22),
                    (3, 17),
                    (3, 7),
                    (12, 2),
                ],
                &[(12, 6), (16, 12), (12, 18), (8, 12), (12, 6)],
            ],
            Back => &[&[(15, 5), (8, 12), (15, 19)]],
            Next => &[&[(9, 5), (16, 12), (9, 19)]],
        };
        let g = self.surface.graphics;
        self.surface.with_pen(
            color,
            (d as f32 * self.scale * 0.085).max(1.45),
            |pen| unsafe {
                GdipSetPenLineJoin(pen, LineJoinRound);
                GdipSetPenLineCap197819(pen, LineCapRound, LineCapRound, DashCapRound);
                if matches!(kind, Clock | Glass) {
                    let a = point(3, 3);
                    let sz =
                        if matches!(kind, Glass) { 14. } else { 18. } * d as f32 * self.scale / 24.;
                    GdipDrawEllipse(g, pen, a.X, a.Y, sz, sz);
                }
                for path in paths {
                    let pts: Vec<_> = path.iter().map(|&(x, y)| point(x, y)).collect();
                    let result = GdipDrawLines(g, pen, pts.as_ptr(), pts.len() as i32);
                    if result != gp::Ok {
                        return result;
                    }
                }
                gp::Ok
            },
        )
    }
}

// GDI+ cannot select a variable font axis. These static Latin instances of
// the bundled Outfit face (OFL) provide 450 and 700 without installing fonts.
pub(in crate::overlay::render) struct Typeface {
    collection: *mut GpFontCollection,
    pub(super) family: *mut GpFontFamily,
}
impl Typeface {
    pub(super) fn new() -> Option<Self> {
        let mut f = Self {
            collection: null_mut(),
            family: null_mut(),
        };
        unsafe {
            status(GdipNewPrivateFontCollection(&mut f.collection)).ok()?;
            for bytes in [
                include_bytes!("../../../../../src/assets/OutfitOverlay-Regular.ttf").as_slice(),
                include_bytes!("../../../../../src/assets/OutfitOverlay-Bold.ttf").as_slice(),
            ] {
                status(GdipPrivateAddMemoryFont(
                    f.collection,
                    bytes.as_ptr().cast(),
                    bytes.len() as i32,
                ))
                .ok()?;
            }
            status(GdipCreateFontFamilyFromName(
                wide("Outfit Overlay").as_ptr(),
                f.collection,
                &mut f.family,
            ))
            .ok()?;
        }
        Some(f)
    }
}
impl Drop for Typeface {
    fn drop(&mut self) {
        unsafe {
            if !self.family.is_null() {
                GdipDeleteFontFamily(self.family);
            }
            if !self.collection.is_null() {
                GdipDeletePrivateFontCollection(&mut self.collection);
            }
        }
    }
}
