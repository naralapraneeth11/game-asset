//! Live smoothing (One Euro) and offline smoothing (confidence-weighted local quadratic fit).

#[derive(Clone, Copy, Default)]
pub struct OneEuro { x: f64, dx: f64, init: bool }
impl OneEuro {
    /// Smooths hard when still, follows quickly when moving.
    pub fn step(&mut self, v: f64, dt: f64, min_cut: f64, beta: f64) -> f64 {
        if !self.init || dt > 0.5 { self.init = true; self.x = v; self.dx = 0.; return v; }
        let a = |fc: f64| { let r = std::f64::consts::TAU * fc * dt; r / (r + 1.) };
        let dt1 = dt.max(1e-4);
        self.dx += a(1.0) * ((v - self.x) / dt1 - self.dx);
        self.x += a(min_cut + beta * self.dx.abs()) * (v - self.x);
        self.x
    }
}

/// Zero-lag smoothing + resampling at time `t`: fits a parabola around `t`,
/// weighting each sample by a Gaussian and by how much we trust it.
/// Occluded samples (weight ~0) are bridged from both sides.
pub fn local_fit(ts: &[f64], ys: &[f64], ws: &[f64], t: f64, sigma: f64) -> (f64, f64) {
    let mut s = sigma;
    for _ in 0..5 {
        let lo = ts.partition_point(|&x| x < t - 3.2 * s);
        let hi = ts.partition_point(|&x| x <= t + 3.2 * s);
        let mut m = [0f64; 5];
        let mut b = [0f64; 3];
        for i in lo..hi {
            let d = (ts[i] - t) / s;
            let w = (-0.5 * d * d).exp() * ws[i];
            let mut p = w;
            for k in 0..5 { m[k] += p; if k < 3 { b[k] += p * ys[i]; } p *= d; }
        }
        if m[0] > 0.6 {
            let r = 1e-3 * m[0]; // tiny ridge keeps sparse windows sane
            let a = [[m[0], m[1], m[2]], [m[1], m[2] + r, m[3]], [m[2], m[3], m[4] + r * 10.]];
            let det = |a: &[[f64; 3]; 3]| a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
            let d = det(&a);
            if d.abs() > 1e-12 {
                let mut a0 = a;
                for k in 0..3 { a0[k][0] = b[k]; }
                let v = det(&a0) / d;
                if v.is_finite() { return (v, (m[0] / 2.5).min(1.)); }
            }
            return (b[0] / m[0], 0.3);
        }
        s *= 2.;
    }
    // nothing trustworthy nearby: nearest sample, no confidence
    let i = ts.partition_point(|&x| x < t).min(ts.len() - 1);
    (ys[i], 0.)
}
