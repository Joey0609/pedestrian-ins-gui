// 与 ESP 配置页共用的 WMM2025 系数与解算。
const WMM2025_COF = '-29351.8,0,12,0,-1410.8,4545.4,9.7,-21.5,-2556.6,0,-11.6,0,2951.1,-3133.6,-5.2,-27.7,1649.3,-815.1,-8,-12.1,1361,0,-1.3,0,-2404.1,-56.6,-4.2,4,1243.8,237.5,0.4,-0.3,453.6,-549.5,-15.6,-4.1,895,0,-1.6,0,799.5,278.6,-2.4,-1.1,55.7,-133.9,-6,4.1,-281.1,212,5.6,1.6,12.1,-375.6,-7,-4.4,-233.2,0,0.6,0,368.9,45.4,1.4,-0.5,187.2,220.2,0,2.2,-138.7,-122.9,0.6,0.4,-142,43,2.2,1.7,20.9,106.1,0.9,1.9,64.4,0,-0.2,0,63.8,-18.4,-0.4,0.3,76.9,16.8,0.9,-1.6,-115.7,48.8,1.2,-0.4,-40.9,-59.8,-0.9,0.9,14.9,10.9,0.3,0.7,-60.7,72.7,0.9,0.9,79.5,0,0,0,-77,-48.9,-0.1,0.6,-8.8,-14.4,-0.1,0.5,59.3,-1,0.5,-0.8,15.8,23.4,-0.1,0,2.5,-7.4,-0.8,-1,-11.1,-25.1,-0.8,0.6,14.2,-2.3,0.8,-0.2,23.2,0,-0.1,0,10.8,7.1,0.2,-0.2,-17.5,-12.6,0,0.5,2,11.4,0.5,-0.4,-21.7,-9.7,-0.1,0.4,16.9,12.7,0.3,-0.5,15,0.7,0.2,-0.6,-16.8,-5.2,0,0.3,0.9,3.9,0.2,0.2,4.6,0,0,0,7.8,-24.8,-0.1,-0.3,3,12.2,0.1,0.3,-0.2,8.3,0.3,-0.3,-2.5,-3.3,-0.3,0.3,-13.1,-5.2,0,0.2,2.4,7.2,0.3,-0.1,8.6,-0.6,-0.1,-0.2,-8.7,0.8,0.1,0.4,-12.9,10,-0.1,0.1,-1.3,0,0.1,0,-6.4,3.3,0,0,0.2,0,0.1,0,2,2.4,0.1,-0.2,-1,5.3,0,0.1,-0.6,-9.1,-0.3,-0.1,-0.9,0.4,0,0.1,1.5,-4.2,-0.1,0,0.9,-3.8,-0.1,-0.1,-2.7,0.9,0,0.2,-3.9,-9.1,0,0,2.9,0,0,0,-1.5,0,0,0,-2.5,2.9,0,0.1,2.4,-0.6,0,0,-0.6,0.2,0,0.1,-0.1,0.5,-0.1,0,-0.6,-0.3,0,0,-0.1,-1.2,0,0.1,1.1,-1.7,-0.1,0,-1,-2.9,-0.1,0,-0.2,-1.8,-0.1,0,2.6,-2.3,-0.1,0,-2,0,0,0,-0.2,-1.3,0,0,0.3,0.7,0,0,1.2,1,0,-0.1,-1.3,-1.4,0,0.1,0.6,0,0,0,0.6,0.6,0.1,0,0.5,-0.1,0,0,-0.1,0.8,0,0,-0.4,0.1,0,0,-0.2,-1,-0.1,0,-1.3,0.1,0,0,-0.7,0.2,-0.1,-0.1';
    const WMM_N = 12;
    const gC = [], hC = [], dgC = [], dhC = [];
    /**
     * @brief 解析内嵌 NOAA WMM2025 压缩系数字符串，构建 12 阶高斯主磁场与长期变系数表
     */
    (function initWmmTables() {
        const vals = WMM2025_COF.split(',').map(Number);
        let idx = 0;
        for (let n = 0; n <= WMM_N; n++) {
            gC[n] = new Float64Array(n + 1); hC[n] = new Float64Array(n + 1);
            dgC[n] = new Float64Array(n + 1); dhC[n] = new Float64Array(n + 1);
            if (n === 0) continue;
            for (let m = 0; m <= n; m++) {
                gC[n][m] = vals[idx++]; hC[n][m] = vals[idx++];
                dgC[n][m] = vals[idx++]; dhC[n][m] = vals[idx++];
            }
        }
    })();

    /**
     * @brief 获取当前 UTC 时刻对应的十进制年份并钳位至 WMM2025 有效区间 [2025.0, 2030.0]
     * @returns {number} 十进制年份
     */
    function getCurrentDecimalYear() {
        const now = new Date();
        const y = now.getUTCFullYear();
        const s = Date.UTC(y, 0, 1), e = Date.UTC(y + 1, 0, 1);
        const dec = y + (now.getTime() - s) / (e - s);
        return Math.max(2025.0, Math.min(2030.0, dec));
    }

    /**
     * @brief 使用官方 NOAA WMM2025（2025–2029）12 阶球谐模型本地离线计算当地地磁偏角
     * @param {number} latDeg   WGS-84 大地纬度（度，北纬为正）
     * @param {number} lonDeg   WGS-84 大地经度（度，东经为正）
     * @param {number} [altKm]  WGS-84 椭球高（千米，默认 0.05 km）
     * @param {number} [decYear] 计算历元十进制年份（默认取当前系统时间）
     * @returns {{decl: number, year: number}} decl 为当地磁偏角（度，东偏正西偏负），year 为计算历元
     */
    function calcWmm2025Declination(latDeg, lonDeg, altKm = 0.05, decYear = getCurrentDecimalYear()) {
        const dt = decYear - 2025.0;
        const d2r = Math.PI / 180;
        const lat = latDeg * d2r, lon = lonDeg * d2r;
        const a = 6378.137, f = 1.0 / 298.257223563, e2 = f * (2.0 - f);
        const sLat = Math.sin(lat), cLat = Math.cos(lat);
        const rc = a / Math.sqrt(1.0 - e2 * sLat * sLat);
        const xp = (rc + altKm) * cLat, zp = (rc * (1.0 - e2) + altKm) * sLat;
        const r = Math.hypot(xp, zp);
        const sinPhi = zp / r, cosPhi = xp / r;

        const P = Array.from({length: WMM_N + 1}, (_, n) => new Float64Array(n + 1));
        const dP = Array.from({length: WMM_N + 1}, (_, n) => new Float64Array(n + 1));
        P[0][0] = 1.0;
        for (let n = 1; n <= WMM_N; n++) {
            for (let m = 0; m <= n; m++) {
                if (n === m) {
                    const k = Math.sqrt((2 * n - 1) / (2 * n)) * (n === 1 ? Math.SQRT2 : 1.0);
                    P[n][n] = k * cosPhi * P[n - 1][n - 1];
                    dP[n][n] = k * (cosPhi * dP[n - 1][n - 1] - sinPhi * P[n - 1][n - 1]);
                } else if (n === 1 && m === 0) {
                    P[1][0] = sinPhi; dP[1][0] = cosPhi;
                } else {
                    const k1 = (2 * n - 1) / Math.sqrt(n * n - m * m);
                    const k2 = (n - 1 >= m) ? Math.sqrt(((n - 1) * (n - 1) - m * m) / (n * n - m * m)) : 0.0;
                    P[n][m] = k1 * sinPhi * P[n - 1][m] - (n - 2 >= m ? k2 * P[n - 2][m] : 0.0);
                    dP[n][m] = k1 * (cosPhi * P[n - 1][m] + sinPhi * dP[n - 1][m]) - (n - 2 >= m ? k2 * dP[n - 2][m] : 0.0);
                }
            }
        }
        const cLon = new Float64Array(WMM_N + 1), sLon = new Float64Array(WMM_N + 1);
        cLon[0] = 1.0;
        const c1 = Math.cos(lon), s1 = Math.sin(lon);
        for (let m = 1; m <= WMM_N; m++) {
            cLon[m] = cLon[m - 1] * c1 - sLon[m - 1] * s1;
            sLon[m] = sLon[m - 1] * c1 + cLon[m - 1] * s1;
        }
        const ratio = 6371.2 / r;
        let rn = ratio * ratio, bx = 0.0, by = 0.0, bz = 0.0;
        for (let n = 1; n <= WMM_N; n++) {
            rn *= ratio;
            for (let m = 0; m <= n; m++) {
                const gn = gC[n][m] + dt * dgC[n][m], hn = hC[n][m] + dt * dhC[n][m];
                const ghCos = gn * cLon[m] + hn * sLon[m], ghSin = gn * sLon[m] - hn * cLon[m];
                bx -= rn * ghCos * dP[n][m];
                by += rn * m * ghSin * P[n][m];
                bz -= rn * (n + 1) * ghCos * P[n][m];
            }
        }
        by = (Math.abs(cosPhi) > 1e-10) ? (by / cosPhi) : 0.0;
        const psi = Math.atan2(zp, xp) - lat;
        const X = bx * Math.cos(psi) - bz * Math.sin(psi);
        const Y = by;
        return { decl: Math.atan2(Y, X) * (180 / Math.PI), year: decYear };
    }

    const CITY_PRESETS = [
        {name: '长春', lat: 43.8171, lon: 125.3235, alt: 0.22},
        {name: '哈尔滨', lat: 45.8038, lon: 126.5350, alt: 0.14},
        {name: '沈阳', lat: 41.8057, lon: 123.4315, alt: 0.05},
        {name: '北京', lat: 39.9042, lon: 116.4074, alt: 0.05},
        {name: '上海', lat: 31.2304, lon: 121.4737, alt: 0.01},
        {name: '南京', lat: 32.0603, lon: 118.7969, alt: 0.02},
        {name: '杭州', lat: 30.2741, lon: 120.1551, alt: 0.02},
        {name: '武汉', lat: 30.5928, lon: 114.3055, alt: 0.03},
        {name: '广州', lat: 23.1291, lon: 113.2644, alt: 0.02},
        {name: '深圳', lat: 22.5431, lon: 114.0579, alt: 0.02},
        {name: '成都', lat: 30.5728, lon: 104.0668, alt: 0.50},
        {name: '西安', lat: 34.3416, lon: 108.9398, alt: 0.40},
        {name: '乌鲁木齐', lat: 43.8256, lon: 87.6168, alt: 0.80},
        {name: '拉萨', lat: 29.6500, lon: 91.1000, alt: 3.65}
    ];

window.localMagneticModel={cities:CITY_PRESETS,calculate:calcWmm2025Declination};
