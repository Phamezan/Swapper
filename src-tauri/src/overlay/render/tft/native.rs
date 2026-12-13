//! GDI+ typography and line icons for the native TFT panel.
use super::{paint::Canvas, *};

pub(super) enum Glyph {
    Brand,
    Academy,
    Team,
    Pin,
    Star,
    Bag,
    Crystal,
    Lock,
    Carousel,
    Group,
    Glass,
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
        let x = x + self.panel.offset();
        let point = |u: i32, v: i32| PointF {
            X: ((x + (w - d) / 2) as f32 + u as f32 * d as f32 / 24.) * self.scale,
            Y: ((y + (h - d) / 2) as f32 + v as f32 * d as f32 / 24.) * self.scale,
        };
        let paths: &[&[(i32, i32)]] = match kind {
            Brand => &[
                &[
                    (2, 6),
                    (15, 6),
                    (15, 2),
                    (22, 8),
                    (15, 14),
                    (15, 10),
                    (2, 10),
                ],
                &[
                    (22, 14),
                    (9, 14),
                    (9, 10),
                    (2, 16),
                    (9, 22),
                    (9, 18),
                    (22, 18),
                ],
            ],
            Academy => &[
                &[
                    (12, 0),
                    (16, 8),
                    (12, 12),
                    (8, 8),
                    (12, 0),
                    (12, 4),
                    (10, 8),
                    (12, 9),
                    (14, 8),
                    (12, 4),
                ],
                &[
                    (16, 3),
                    (20, 8),
                    (12, 15),
                    (4, 8),
                    (8, 3),
                    (0, 8),
                    (0, 19),
                    (7, 24),
                    (3, 19),
                    (3, 11),
                    (12, 19),
                    (21, 11),
                    (21, 19),
                    (17, 24),
                    (24, 19),
                    (24, 8),
                ],
                &[(5, 16), (9, 19), (7, 20), (5, 19)],
                &[(19, 16), (15, 19), (17, 20), (19, 19)],
            ],
            Team => &[
                &[
                    (12, 2),
                    (21, 7),
                    (21, 17),
                    (12, 22),
                    (3, 17),
                    (3, 7),
                    (12, 2),
                ],
                &[
                    (12, 8),
                    (16, 10),
                    (16, 14),
                    (12, 16),
                    (8, 14),
                    (8, 10),
                    (12, 8),
                ],
            ],
            Group => &[
                &[(6, 21), (7, 16), (10, 13), (14, 13), (17, 16), (18, 21)],
                &[(0, 19), (1, 15), (5, 13), (4, 19)],
                &[(20, 19), (19, 13), (23, 15), (24, 19)],
            ],
            Crystal => &[
                &[(2, 9), (7, 4), (10, 4), (8, 9)],
                &[(10, 9), (12, 4), (14, 9)],
                &[(14, 4), (17, 4), (22, 9), (16, 9)],
                &[(2, 11), (8, 11), (11, 20)],
                &[(10, 11), (14, 11), (12, 20)],
                &[(16, 11), (22, 11), (13, 20)],
            ],
            Lock => &[
                &[(5, 10), (19, 10), (19, 21), (5, 21), (5, 10)],
                &[(8, 10), (8, 6), (10, 3), (14, 3), (16, 6), (16, 10)],
            ],
            Carousel => &[&[(5, 16), (12, 5), (19, 16), (5, 16)]],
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
                &[(22, 2), (21, 7), (12, 17), (7, 13), (17, 3)],
                &[
                    (5, 12),
                    (12, 19),
                    (10, 21),
                    (8, 19),
                    (4, 23),
                    (2, 21),
                    (6, 17),
                    (3, 14),
                ],
            ],
            Glass => &[&[(15, 15), (21, 21)]],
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
        if matches!(kind, Group | Carousel) {
            let circles = if matches!(kind, Group) {
                [(8, 4, 8), (2, 7, 5), (17, 7, 5)]
            } else {
                [(9, 2, 6), (2, 13, 6), (16, 13, 6)]
            };
            for (u, v, size) in circles {
                let a = point(u, v);
                let r = size as f32 * d as f32 * self.scale / 24.;
                self.surface.with_brush(color, |brush| unsafe {
                    GdipFillEllipse(g, brush, a.X, a.Y, r, r)
                })?;
            }
        }
        if matches!(kind, Brand | Academy | Group | Star | Bag | Crystal) {
            for path in paths {
                let pts: Vec<_> = path.iter().map(|&(x, y)| point(x, y)).collect();
                self.surface.with_brush(color, |brush| unsafe {
                    GdipFillPolygon(g, brush, pts.as_ptr(), pts.len() as i32, FillModeAlternate)
                })?;
            }
            return Ok(());
        }
        self.surface.with_pen(
            color,
            (d as f32 * self.scale * 0.085).max(1.45),
            |pen| unsafe {
                GdipSetPenLineJoin(pen, LineJoinRound);
                GdipSetPenLineCap197819(pen, LineCapRound, LineCapRound, DashCapRound);
                if matches!(kind, Glass) {
                    let a = point(3, 3);
                    let sz = 14. * d as f32 * self.scale / 24.;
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
