// @ts-check
// Довжина машини за моделлю. Ключ — CarPath із session string, лише малі літери й
// цифри. Значення — [міліметри, джерело]. iRacing не віддає розмірів у телеметрії,
// зате пише довжину в мануалі до машини («TECH SPECS → LENGTH»), тож мануал —
// перше джерело. Далі виробник, серія, Wikipedia. Довжину не вгадуємо: якщо джерела
// немає або вони розходяться, моделі тут немає і діє carLength з налаштувань.

const MANUAL = 'https://s100.iracing.com/wp-content/uploads/';

/** @type {Record<string, [number, string]>} */
const CARS = {
  // GT3
  amvantageevogt3: [4547, MANUAL + '2026/01/Aston-Martin-GT3-Evo-V1.pdf'],
  audir8gt3: [4583, MANUAL + '2023/10/UM-Audi-R8-LMS-GT3-Manual.pdf'],
  audir8lmsevo2gt3: [4599, MANUAL + '2024/07/Audi-R8-LMS-EVO-II-GT3_Manual.pdf'],
  bmwm4gt3: [5014, MANUAL + '2024/07/BMW-M4-GT3-Manual_V3.pdf'],
  chevyvettez06rgt3: [4625, MANUAL + '2024/06/Chevrolet-Corvette-Z06-GT3_manual_V2.pdf'],
  ferrari296gt3: [4565, MANUAL + '2024/06/Ferrari-296-GT3-V4.pdf'],
  ferrari488gt3: [4633, MANUAL + '2023/10/UM-Ferrari-488-GT3-Manual-V2.pdf'],
  ferrarievogt3: [4633, MANUAL + '2023/10/Ferrari-488-GT3-EVO-2020.pdf'],
  fordgtgt3: [4640, MANUAL + '2024/01/UM-Ford-GT-GT3-V2.pdf'],
  fordmustanggt3: [4968, MANUAL + '2024/06/Mustang-GT3_Manual_V2.pdf'],
  lamborghinievogt3: [4550, MANUAL + '2024/07/UM-Lamborghini-Huracan-GT3-Evo-V3.pdf'],
  mclaren720sgt3: [4664, MANUAL + '2024/09/Mclaren-720S-GT3_V2.pdf'],
  mclarenmp4: [4515, MANUAL + '2024/01/UM-McLaren-MP4-12C-GT3-V3.pdf'],
  mercedesamgevogt3: [4710, MANUAL + '2026/09/Mercedes-AMG-GT3-2020-Manual_V10.pdf'],
  mercedesamggt3: [4710, MANUAL + '2023/10/UM-Mercedes-AMG-GT3-Manual-V2.pdf'],
  porsche911rgt3: [4629, MANUAL + '2023/10/UM-Porsche-911-GT3-R.pdf'],
  porsche992rgt3: [4619, MANUAL + '2024/09/Porsche-911-GT3-R-992_V2.pdf'],
  // GT4, TCR, кубкові й дорожні
  amvantagegt4: [4520, MANUAL + '2025/03/Aston-Vantage-GT4-Manual_V4.pdf'],
  bmwm4gt4: [4750, MANUAL + '2024/07/BMW-M4-GT4-V2.pdf'],
  bmwm4evogt4: [4863, MANUAL + '2024/12/BMW-M4-G82-GT4-Manual-V2.pdf'],
  mclaren570sgt4: [4606, MANUAL + '2024/07/McLaren-570S-GT4-Manual-V2.pdf'],
  mercedesamggt4: [4619, MANUAL + '2024/07/Mercedes-AMG-GT4-Manual-V2.pdf'],
  porsche718gt4: [4456, MANUAL + '2024/07/Porsche-718-Cayman-GT4-Manual-V5.pdf'],
  audirs3lms: [4589, MANUAL + '2025/03/Audi_RS3_LMS_TCR_V2.pdf'],
  hondacivictyper: [4549, MANUAL + '2025/03/Honda-Civic-Type-R_TCR.pdf'],
  hyundaielantracn7: [4710, MANUAL + '2025/03/Hyundai-Elantra-N-TCR_V3.pdf'],
  hyundaivelostern: [4600, MANUAL + '2025/03/Hyundai-Veloster-N-TC-Manual-V4.pdf'],
  bmwm2csr: [4460, MANUAL + '2024/12/BMW-M2-CSR-Manual_V2.pdf'],
  ferrari296challenge: [4602, MANUAL + '2025/06/Ferrari-296-Challenge.pdf'],
  mx5mx52016: [3911, MANUAL + '2025/02/Global-Mazda-MX5_Manual_V2.pdf'],
  porsche9922cup: [4600, MANUAL + '2026/01/Porsche-Cup-992.2-V1.pdf'],
  porschemissionr: [4326, MANUAL + '2023/09/Porsche-Mission-R-real-Manual-V5-1.pdf'],
  toyotagr86: [4264, MANUAL + '2024/09/Toyota_GR86_Manual_V2.pdf'],
  supercarschevycamarogen3: [4881, MANUAL + '2025/06/Gen-3-Supercars-Manual_V5.pdf'],
  supercarsfordmustanggen3: [4881, MANUAL + '2025/06/Gen-3-Supercars-Manual_V5.pdf'],
  // Прототипи й GTE
  acuraarx06gtp: [5100, MANUAL + '2025/01/Acura-ARX-06-GTP-V2.pdf'],
  bmwlmdh: [5100, MANUAL + '2025/01/BMW-M-Hybrid-V8-V2.pdf'],
  cadillacvseriesrgtp: [5100, MANUAL + '2025/01/Cadillac-V-Series.R-GTP-V2.pdf'],
  porsche963gtp: [5100, MANUAL + '2025/03/Porsche-963-GTP-V2.pdf'],
  dallarap217: [4745, MANUAL + '2025/03/UM-Dallara-P217-LMP2-V2.pdf'],
  ligierjsp320: [4605, MANUAL + '2025/03/Ligier-JS-P320-V2.pdf'],
  bmwm8gte: [4980, MANUAL + '2024/09/BMW-M8-GTE_Manual_V2.pdf'],
  // Формули
  dallarair18: [5000, MANUAL + '2026/01/Dallara-IR18-V3.pdf'],
  dallarair01: [4550, MANUAL + '2023/10/UM-Dallara-iR01-Manual.pdf'],
  formulair04: [4467, MANUAL + '2024/04/FIA-F4-Manual-V3.pdf'],
  formulavee: [3426, MANUAL + '2023/10/Formula-Vee-Manual.pdf'],
  mercedesw12: [5700, MANUAL + '2023/10/UM-Mercedes-AMG-F1-W12-E-Performance-V2.pdf'],
  superformulalights324: [4934, MANUAL + '2024/03/Super-Formula-Lights_Manual_V1.pdf'],
  superformulasf23honda: [5233, MANUAL + '2024/04/Super-Formula-SF23_V4.pdf'],
  superformulasf23toyota: [5233, MANUAL + '2024/04/Super-Formula-SF23_V4.pdf'],
  // Овали й ґрунт
  stockcars2arcachevy25: [4927, MANUAL + '2025/03/ARCA_25_Manual_V1.pdf'],
  stockcars2arcaford25: [4927, MANUAL + '2025/03/ARCA_25_Manual_V1.pdf'],
  stockcars2arcatoyota25: [4927, MANUAL + '2025/03/ARCA_25_Manual_V1.pdf'],
  stockcarschevycamarozl12022: [4902, MANUAL + '2024/03/NASCAR-NextGen-Cars-Manual-V2.pdf'],
  stockcarsfordmustang2022: [4902, MANUAL + '2024/03/NASCAR-NextGen-Cars-Manual-V2.pdf'],
  stockcarstoyotacamry2022: [4902, MANUAL + '2024/03/NASCAR-NextGen-Cars-Manual-V2.pdf'],
  stockcarscamarozl12018: [4882, MANUAL + '2023/10/UM-NASCAR-Cup-Series.pdf'],
  stockcarsfordmustang2019: [4882, MANUAL + '2023/10/UM-NASCAR-Cup-Series.pdf'],
  stockcarstoyotacamry: [4882, MANUAL + '2023/10/UM-NASCAR-Cup-Series.pdf'],
  stockcarschevymontecarlo03: [5156, MANUAL + '2025/06/NASCAR-Gen4-Cup-Cars.pdf'],
  stockcarsfordtaurus03: [5156, MANUAL + '2025/06/NASCAR-Gen4-Cup-Cars.pdf'],
  stockcars2camaro2019: [4953, MANUAL + '2026/03/UM-NASCAR-Oreilly_Manual_V1.pdf'],
  stockcars2mustang2019: [4953, MANUAL + '2026/03/UM-NASCAR-Oreilly_Manual_V1.pdf'],
  stockcars2supra2019: [4953, MANUAL + '2026/03/UM-NASCAR-Oreilly_Manual_V1.pdf'],
  truckssilverado2019: [4877, MANUAL + '2024/05/NASCAR-Trucks-Manual-V6.pdf'],
  trucksfordf150: [4877, MANUAL + '2024/05/NASCAR-Trucks-Manual-V6.pdf'],
  truckstoyotatundra2022: [4877, MANUAL + '2024/05/NASCAR-Trucks-Manual-V6.pdf'],
  latemodel2023: [5054, MANUAL + '2024/09/Late-Model-Stock-Manual_V6.pdf'],
  streetstock: [5207, MANUAL + '2024/05/StreetStocks_Manual_V2.pdf'],
  streetstockstreetstock2: [5207, MANUAL + '2024/05/StreetStocks_Manual_V2.pdf'],
  streetstockstreetstock3: [5207, MANUAL + '2024/05/StreetStocks_Manual_V2.pdf'],
  legendsford34c: [3158, MANUAL + '2025/03/Legends-Ford-Coupe_Manual_V1.pdf'],
  ministock: [4521, MANUAL + '2024/09/Mini_Stock_Manual-V1.pdf'],
  dirtministock: [4521, MANUAL + '2024/09/Dirt_Mini_Stock_Manual.pdf'],
  srx: [4825, MANUAL + '2024/03/SRX_Manual_V3.pdf'],
  dirtmodifiedbigblock: [4724, MANUAL + '2023/10/UM-Big-Block-Modified-V2.pdf'],
  dirtmodified358: [4724, MANUAL + '2023/10/UM-Big-Block-Modified-V2.pdf'],
  dirtmicrosprintwinged: [2870, MANUAL + '2024/03/Dirt_Micro-Sprint_Manual.pdf'],
  dirtmicrosprintnonwinged: [2870, MANUAL + '2024/03/Dirt_Micro-Sprint_Manual.pdf'],
  dirtmicrosprintwingedoutlaw: [2870, MANUAL + '2024/03/Dirt_Micro-Sprint_Manual.pdf'],
  dirtmicrosprintnonwingedoutlaw: [2870, MANUAL + '2024/03/Dirt_Micro-Sprint_Manual.pdf'],
  crosscartn11: [2550, MANUAL + '2026/01/FIA-Cross-Car-V1.pdf'],
  // Без мануалу або з помилкою в ньому
  acuransxevo22gt3: [4612, 'https://acuranews.com/en-US/releases/road-car-vs-race-car-acura-pits-nsx-supercar-against-racing-counterpart-the-nsx-gt3-evo'], // мануал iRacing: 4800, але Acura в таблиці розмірів гоночної машини дає 4612
  porsche992cup: [4585, 'https://download.newsroom.porsche.com/dam/jcr:584909f3-fb23-4181-b134-ab56d3ba3153/PI20201212e_TechSpecs_Porsche%20911%20GT3%20Cup.pdf'], // у мануалі iRacing стоять розміри GT3 R
  bmwm2g87: [4587, 'https://www.bmw-m.com/en/fastlane/motorsport/race-cars/bmw-m2-racing.html'],
  radicalsr8: [4100, 'https://en.wikipedia.org/wiki/Radical_SR8'],
  radicalsr10: [4077, 'https://radical.ariseracing.com.au/cars/item/radical-sr10'],
  renaultcliocup: [4050, 'https://www.gotothegrid.com/en/blog/clio-cup-series-the-clio-5-cup-carrying-on-renaults-great-one-make-legacy'],
  euronascar: [5080, 'https://worldofeuronascar.com/nascar-euro-series/the-cars/'],
  astonmartindbr9: [4687, 'https://en.wikipedia.org/wiki/Aston_Martin_DBR9'],
  c6r: [4511, 'https://en.wikipedia.org/wiki/Chevrolet_Corvette_C6.R'],
  c8rvettegte: [4630, 'https://en.wikipedia.org/wiki/Chevrolet_Corvette_C8.R'],
  ferrari488gte: [4614, 'https://en.wikipedia.org/wiki/Ferrari_488_GTE'],
  fordgt2017: [4763, 'https://www.thehenryford.org/collections/explore/artifact/442773?AssetId=THF176679'], // 187.5 дюйма
  porsche991rsr: [4557, 'https://newsroom.porsche.com/en/products/porsche-911-rsr-le-mans-world-premiere-los-angeles-auto-show-2016-13145.html'], // без спліттера, крила й дифузора
  audir18: [4650, 'https://en.wikipedia.org/wiki/Audi_R18'],
  porsche919: [4650, 'https://en.wikipedia.org/wiki/Porsche_919_Hybrid'],
  dallaradw12: [5012, 'https://www.indianapolismotorspeedway.com/news-multimedia/news/2012/03/23/dallara-dw12-specifications'],
  dallarail15: [4876, 'https://www.indynxt.com/Fan-Info/INDY-NXT-101/What-to-Know'],
  formularenault20: [4270, 'https://en.wikipedia.org/wiki/Formula_Renault_Eurocup'],
  formularenault35: [5070, 'https://en.wikipedia.org/wiki/Dallara_T12'],
};

/** @type {Map<string, number|null>} — щоб не чистити той самий рядок щокадру */
const cache = new Map();

/**
 * @param {string|null|undefined} carPath — напр. "mx5 mx52016"
 * @returns {number|null} — метри; null = моделі немає в таблиці
 */
function carLengthFor(carPath) {
  if (!carPath) return null;
  let length = cache.get(carPath);
  if (length === undefined) {
    const key = carPath.toLowerCase().replace(/[^a-z0-9]/g, '');
    length = Object.hasOwn(CARS, key) ? CARS[key][0] / 1000 : null;
    cache.set(carPath, length);
  }
  return length;
}

module.exports = { CARS, carLengthFor };
