const express = require('express');
const { Pool } = require('pg');

const app = express();
app.use(express.json({ limit: '10mb' }));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false
});

const TEST_MODEL_FEE = 50; // 50 EGP per test model

let dbInitialized = false;

async function initDb() {
  if (!process.env.DATABASE_URL || dbInitialized) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      phone VARCHAR(25) UNIQUE NOT NULL,
      wallet_balance NUMERIC(12, 2) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS product_tests (
      id SERIAL PRIMARY KEY,
      phone VARCHAR(25) NOT NULL REFERENCES users(phone),
      category VARCHAR(100) NOT NULL,
      proposed_price NUMERIC(12, 2) NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'PAID_READY',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    ALTER TABLE product_tests
      ADD COLUMN IF NOT EXISTS product_name TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(12, 2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS test_fee NUMERIC(12, 2) DEFAULT 50,
      ADD COLUMN IF NOT EXISTS profit_per_unit NUMERIC(12, 2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS margin_pct NUMERIC(6, 2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS image_data TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS image_score INTEGER DEFAULT 0,
      ADD COLUMN IF NOT EXISTS image_review TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS ad_budget NUMERIC(12, 2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS est_reach INTEGER DEFAULT 0,
      ADD COLUMN IF NOT EXISTS est_orders INTEGER DEFAULT 0;
  `);

  dbInitialized = true;
}

function evaluateProduct({ hasImage, unitCost, proposedPrice, marginPct, adBudget, category, notes }) {
  let score = 55;
  const strengths = [];
  const weaknesses = [];

  if (hasImage) {
    score += 20;
    strengths.push('تم إرفاق صورة للمنتج مما يعزز جاهزية الاختبار البصري');
  } else {
    weaknesses.push('لم يتم إرفاق صورة للمنتج بعد؛ وجود صورة واضحة يرفع جودة التقييم');
  }

  if (marginPct >= 40) {
    score += 15;
    strengths.push('هامش ربح جيد (' + marginPct.toFixed(1) + '%) يتحمل مصاريف التسويق والاختبار');
  } else if (marginPct > 0) {
    score += 5;
    weaknesses.push('هامش الربح (' + marginPct.toFixed(1) + '%) متوسط؛ راجع التكلفة أو السعر لرفع الأمان');
  } else {
    weaknesses.push('لا يوجد هامش ربح إيجابي بالسعر والتكلفة الحاليين');
  }

  if (proposedPrice > 0 && unitCost >= 0) {
    strengths.push('تسعير محدد بوضوح عند ' + proposedPrice.toFixed(2) + ' ج.م');
  }

  if (!notes || notes.trim().length < 5) {
    weaknesses.push('إضافة وصف مختصر للخامة والجمهور المستهدف تحسّن دقة المحاكاة');
  } else {
    score += 5;
    strengths.push('تتوفر ملاحظات وصفية مساعدة لتحديد زاوية العرض');
  }

  score = Math.max(10, Math.min(98, score));

  const budget = Math.max(0, Number(adBudget) || 0);
  const effectiveBudget = budget > 0 ? budget : 500;
  const cpm = 45;
  const estReach = Math.round((effectiveBudget / cpm) * 1000);
  const priceFactor = proposedPrice > 5000 ? 0.65 : proposedPrice > 1500 ? 0.85 : 1.0;
  const marginFactor = marginPct >= 35 ? 1.15 : marginPct >= 15 ? 1.0 : 0.7;
  const estOrders = Math.max(0, Math.round((effectiveBudget / 140) * priceFactor * marginFactor));

  const reviewText =
    'التقييم البصري: ' + score + '/100 | ' +
    'نقاط القوة: ' + (strengths.length ? strengths.join('، ') : 'بيانات أولية') + ' | ' +
    'نقاط التحسين: ' + (weaknesses.length ? weaknesses.join('، ') : 'لا توجد ملاحظات سلبية بارزة');

  return { score, reviewText, estReach, estOrders };
}

async function analyzeWithGemini({
  productName,
  category,
  unitCost,
  proposedPrice,
  profitPerUnit,
  marginPct,
  adBudget,
  notes,
  imageData,
  fallbackEval
}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn('GEMINI_API_KEY is missing; using fallback evaluation.');
    return {
      ...fallbackEval,
      reviewText: '[تقييم احتياطي - لم يتم العثور على GEMINI_API_KEY]\n' + fallbackEval.reviewText
    };
  }

  const prompt = [
    'أنت مستشار دراسات جدوى، تسعير منتجات، وتحليل سوق تجاري في السوق المصري.',
    'ادرس المنتج المرفق بدقة وباللغة العربية الواضحة والعملية، ورتب الدراسة في النقاط الخمس التالية بالضبط:',
    '1) دراسة السوق والمنافسة: كيف يبدو الطلب على هذا المنتج في السوق الحالي، وما أبرز البدائل أو المنافسين ومستوى جودتهم؟',
    '2) مقارنة أسعار السوق واقتراح سعر البيع: ما النطاق السعري المعتاد في السوق لمنتجات مشابهة، وما سعر البيع المقترح تحديداً مقارنة بتكلفة الوحدة (' + Number(unitCost || 0).toFixed(2) + ' ج.م) والهامش الحالي (' + Number(marginPct || 0).toFixed(2) + '%)؟ وضح السبب بوضوح.',
    '3) الجمهور المستهدف وزاوية العرض: من هو المشتري الأنسب، وما أفضل زاوية أو ميزة نبرزها في الإعلان والعرض؟',
    '4) تحليل الصورة والتصميم: قيّم الصورة المرفقة (أو نبّه لغيابها) من حيث الوضوح، الإضاءة، الجاذبية، وما الذي يمكن تحسينه فيها.',
    '5) الجدوى والطلب والمخاطر: قيّم ميزانية الحملة (' + Number(adBudget || 0).toFixed(2) + ' ج.م) والوصول/الطلب التقديري (' + Number(fallbackEval.estReach || 0) + ' وصول | ' + Number(fallbackEval.estOrders || 0) + ' طلب)، واذكر أهم مخاطر التنفيذ وكيف نتجنبها.',
    'بيانات النموذج:',
    '- اسم المنتج: ' + (productName || 'غير محدد'),
    '- التصنيف: ' + (category || 'عام'),
    '- تكلفة الوحدة: ' + Number(unitCost || 0).toFixed(2) + ' ج.م',
    '- السعر المقترح حالياً: ' + Number(proposedPrice || 0).toFixed(2) + ' ج.م',
    '- ربح الوحدة الحالي: ' + Number(profitPerUnit || 0).toFixed(2) + ' ج.م',
    '- هامش الربح الحالي: ' + Number(marginPct || 0).toFixed(2) + '%',
    '- ميزانية الحملة الاختبارية: ' + Number(adBudget || 0).toFixed(2) + ' ج.م',
    '- ملاحظات إضافية: ' + (notes || 'لا توجد')
  ].join('\n');

  const parts = [{ text: prompt }];

  if (imageData && typeof imageData === 'string' && imageData.startsWith('data:')) {
    const match = imageData.match(/^data:([^;]+);base64,(.+)$/);
    if (match) {
      parts.push({
        inline_data: {
          mime_type: match[1],
          data: match[2]
        }
      });
    }
  }

  const modelsToTry = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  const errors = [];

  for (const modelName of modelsToTry) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);

    try {
      const resp = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/' +
          encodeURIComponent(modelName) +
          ':generateContent?key=' +
          encodeURIComponent(apiKey),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }]
          }),
          signal: controller.signal
        }
      );

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        errors.push(modelName + ' HTTP ' + resp.status + ': ' + errBody.slice(0, 200));
        continue;
      }

      const json = await resp.json();
      const aiText =
        json &&
        json.candidates &&
        json.candidates[0] &&
        json.candidates[0].content &&
        Array.isArray(json.candidates[0].content.parts)
          ? json.candidates[0].content.parts.map((p) => p.text || '').join('\n').trim()
          : '';

      if (!aiText) {
        errors.push(modelName + ': empty response text');
        continue;
      }

      return {
        score: fallbackEval.score,
        reviewText: aiText,
        estReach: fallbackEval.estReach,
        estOrders: fallbackEval.estOrders
      };
    } catch (err) {
      errors.push(modelName + ': ' + (err && err.message ? err.message : String(err)));
    } finally {
      clearTimeout(timeout);
    }
  }

  console.error('analyzeWithGemini failed, using fallbackEval:', errors.join(' | '));
  return {
    ...fallbackEval,
    reviewText:
      '[تقييم احتياطي مؤقت - تعذر الوصول لـ Gemini الآن: ' +
      (errors[0] || 'غير محدد') +
      ']\n' +
      fallbackEval.reviewText
  };
}

app.get('/api/health', async (req, res) => {
  try {
    await initDb();
    await pool.query('SELECT 1');
    res.json({ ok: true, app: 'TEST PRODUCT BY MEGA', db: 'connected', testFeeEgp: TEST_MODEL_FEE });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/tests', async (req, res) => {
  try {
    await initDb();
    const { rows } = await pool.query(`
      SELECT
        id,
        phone,
        category,
        proposed_price,
        status,
        created_at,
        COALESCE(product_name, '') AS product_name,
        COALESCE(unit_cost, 0) AS unit_cost,
        COALESCE(test_fee, 50) AS test_fee,
        COALESCE(profit_per_unit, 0) AS profit_per_unit,
        COALESCE(margin_pct, 0) AS margin_pct,
        COALESCE(notes, '') AS notes,
        COALESCE(image_data, '') AS image_data,
        COALESCE(image_score, 0) AS image_score,
        COALESCE(image_review, '') AS image_review,
        COALESCE(ad_budget, 0) AS ad_budget,
        COALESCE(est_reach, 0) AS est_reach,
        COALESCE(est_orders, 0) AS est_orders
      FROM product_tests
      ORDER BY id DESC
    `);
    res.json({ ok: true, tests: rows });
  } catch (err) {
    console.error('GET /api/tests error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/tests', async (req, res) => {
  try {
    await initDb();
    const phone = String(req.body.phone || '').trim();
    const productName = String(req.body.product_name || '').trim();
    const category = String(req.body.category || 'عام').trim() || 'عام';
    const unitCost = Math.max(0, Number(req.body.unit_cost) || 0);
    const proposedPrice = Math.max(0, Number(req.body.proposed_price) || 0);
    const adBudget = Math.max(0, Number(req.body.ad_budget) || 0);
    const notes = String(req.body.notes || '').trim();
    const imageData = typeof req.body.image_data === 'string' ? req.body.image_data : '';

    if (imageData && imageData.length > 4500000) {
      return res.status(400).json({ ok: false, error: 'حجم الصورة كبير جداً، اختر صورة أصغر (أقل من ~3 ميجابايت)' });
    }

    if (!phone) {
      return res.status(400).json({ ok: false, error: 'رقم الهاتف مطلوب لربط النموذج بحساب المستخدم' });
    }
    if (!productName) {
      return res.status(400).json({ ok: false, error: 'اسم المنتج أو النموذج مطلوب' });
    }

    await pool.query(
      `INSERT INTO users (phone, wallet_balance)
       VALUES ($1, 0)
       ON CONFLICT (phone) DO NOTHING`,
      [phone]
    );

    const profitPerUnit = Number((proposedPrice - unitCost).toFixed(2));
    const marginPct = proposedPrice > 0
      ? Number((((proposedPrice - unitCost) / proposedPrice) * 100).toFixed(2))
      : 0;

    const baseEval = evaluateProduct({
      hasImage: Boolean(imageData),
      unitCost,
      proposedPrice,
      marginPct,
      adBudget,
      category,
      notes
    });

    const evalResult = await analyzeWithGemini({
      productName,
      category,
      unitCost,
      proposedPrice,
      profitPerUnit,
      marginPct,
      adBudget,
      notes,
      imageData,
      fallbackEval: baseEval
    });

    const { rows } = await pool.query(
      `INSERT INTO product_tests
        (phone, category, proposed_price, status, product_name, unit_cost, test_fee, profit_per_unit, margin_pct, notes, image_data, image_score, image_review, ad_budget, est_reach, est_orders)
       VALUES ($1, $2, $3, 'PAID_READY', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       RETURNING *`,
      [
        phone,
        category,
        proposedPrice,
        productName,
        unitCost,
        TEST_MODEL_FEE,
        profitPerUnit,
        marginPct,
        notes,
        imageData,
        evalResult.score,
        evalResult.reviewText,
        adBudget,
        evalResult.estReach,
        evalResult.estOrders
      ]
    );

    res.status(201).json({ ok: true, test: rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

const HTML_PAGE = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>TEST PRODUCT BY MEGA</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Tahoma, Arial, sans-serif; background: #0f291e; color: #ffffff; min-height: 100vh; padding: 24px 14px; }
    .container { max-width: 860px; margin: 0 auto; }
    .card { background: #163829; border: 1px solid #c69c6d; border-radius: 14px; padding: 22px; margin-bottom: 18px; box-shadow: 0 12px 30px rgba(0,0,0,0.35); }
    .header-top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; border-bottom: 1px solid rgba(198, 156, 109, 0.28); padding-bottom: 14px; margin-bottom: 16px; }
    h1 { margin: 0 0 4px; color: #e6c29f; font-size: 22px; }
    h2 { margin: 0 0 14px; color: #e6c29f; font-size: 17px; }
    p { margin: 0; color: #d8e6df; font-size: 13px; line-height: 1.7; }
    .badge { background: rgba(198, 156, 109, 0.16); border: 1px solid #c69c6d; color: #f0cfa8; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: bold; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .field { margin-bottom: 12px; }
    label { display: block; font-size: 13px; color: #e6c29f; margin-bottom: 6px; }
    input, textarea { width: 100%; padding: 10px 12px; border-radius: 8px; border: 1px solid #3c6653; background: #0f291e; color: #ffffff; font-family: inherit; font-size: 14px; }
    input[type="file"] { padding: 8px; }
    input:focus, textarea:focus { outline: none; border-color: #c69c6d; }
    .img-preview-wrap { margin-top: 8px; display: none; align-items: center; gap: 12px; }
    .img-preview { width: 86px; height: 86px; object-fit: cover; border-radius: 8px; border: 1px solid #c69c6d; }
    .preview-box { background: #0f291e; border: 1px dashed #c69c6d; border-radius: 10px; padding: 14px; margin: 12px 0 16px; display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; text-align: center; }
    .metric-label { font-size: 12px; color: #b7cfc3; }
    .metric-val { font-size: 16px; font-weight: bold; color: #e6c29f; margin-top: 4px; }
    button { background: #c69c6d; color: #0f291e; border: none; padding: 10px 18px; border-radius: 8px; font-weight: bold; cursor: pointer; font-size: 14px; }
    button:hover { background: #d9b287; }
    button.secondary { background: transparent; color: #e6c29f; border: 1px solid #c69c6d; }
    button.pdf-btn { padding: 6px 12px; font-size: 12px; background: #c69c6d; color: #0f291e; }
    .status { margin-top: 10px; font-size: 13px; color: #9be7c4; }
    .test-item { background: #0f291e; border: 1px solid rgba(198, 156, 109, 0.35); border-radius: 10px; padding: 14px; margin-bottom: 12px; }
    .test-row { display: flex; gap: 14px; align-items: flex-start; flex-wrap: wrap; }
    .test-thumb { width: 78px; height: 78px; object-fit: cover; border-radius: 8px; border: 1px solid #c69c6d; flex-shrink: 0; }
    .test-body { flex: 1; min-width: 220px; }
    .test-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
    .test-name { font-weight: bold; color: #f0cfa8; font-size: 15px; }
    .test-meta { font-size: 12px; color: #b7cfc3; }
    .test-stats { display: flex; flex-wrap: wrap; gap: 12px; font-size: 13px; color: #e6f2ec; margin-top: 8px; }
    .review-box { margin-top: 8px; padding: 8px 10px; border-radius: 8px; background: rgba(198, 156, 109, 0.1); font-size: 12px; color: #f3dcc0; line-height: 1.7; }
    .actions-row { margin-top: 10px; display: flex; justify-content: flex-end; gap: 8px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="card">
      <div class="header-top">
        <div>
          <h1>TEST PRODUCT BY MEGA</h1>
          <p>منصة الاختبار الافتراضي للمنتجات والنماذج — تسعير، تقييم صورة، محاكاة طلب، وتقارير PDF.</p>
        </div>
        <div class="badge">رسوم النموذج الاختباري: 50 جنيه</div>
      </div>
      <button class="secondary" onclick="checkHealth()">فحص حالة السيرفر وقاعدة البيانات</button>
      <div id="healthStatus" class="status"></div>
    </div>

    <div class="card">
      <h2>إضافة نموذج اختبار + رفع صورة + محاكاة الحملة</h2>
      <form id="testForm" onsubmit="saveTest(event)">
        <div class="grid">
          <div class="field">
            <label>رقم الهاتف (لربط الحساب) *</label>
            <input id="phone" type="text" required placeholder="مثال: 01133136932" />
          </div>
          <div class="field">
            <label>اسم المنتج أو النموذج *</label>
            <input id="product_name" type="text" required placeholder="مثال: حامل اقلام مكتب" />
          </div>
          <div class="field">
            <label>التصنيف *</label>
            <input id="category" type="text" required placeholder="مثال: ديكور مكتبي" />
          </div>
        </div>

        <div class="grid">
          <div class="field">
            <label>تكلفة الوحدة (جنيه)</label>
            <input id="unit_cost" type="number" step="0.01" min="0" value="0" oninput="updateSim()" />
          </div>
          <div class="field">
            <label>سعر البيع المقترح (جنيه) *</label>
            <input id="proposed_price" type="number" step="0.01" min="0" required value="0" oninput="updateSim()" />
          </div>
          <div class="field">
            <label>ميزانية حملة اختبارية (جنيه)</label>
            <input id="ad_budget" type="number" step="1" min="0" value="500" oninput="updateSim()" />
          </div>
        </div>

        <div class="field">
          <label>رفع صورة المنتج (اختياري — يُفضل أقل من 2 ميجابايت)</label>
          <input id="product_image" type="file" accept="image/*" onchange="handleImageChange(event)" />
          <div id="imgPreviewWrap" class="img-preview-wrap">
            <img id="imgPreview" class="img-preview" alt="معاينة الصورة" />
            <span id="imgInfo" class="test-meta"></span>
          </div>
        </div>

        <div class="preview-box">
          <div>
            <div class="metric-label">ربح الوحدة</div>
            <div id="calcProfit" class="metric-val">0.00 ج.م</div>
          </div>
          <div>
            <div class="metric-label">هامش الربح</div>
            <div id="calcMargin" class="metric-val">0.00%</div>
          </div>
          <div>
            <div class="metric-label">الوصول التقديري</div>
            <div id="calcReach" class="metric-val">0</div>
          </div>
          <div>
            <div class="metric-label">الطلب التقديري</div>
            <div id="calcOrders" class="metric-val">0 طلب</div>
          </div>
          <div>
            <div class="metric-label">رسوم النموذج</div>
            <div id="calcFee" class="metric-val">50.00 ج.م</div>
          </div>
        </div>

        <div class="field">
          <label>ملاحظات أولية عن النموذج</label>
          <textarea id="notes" rows="2" placeholder="أي تفاصيل عن الخامة أو المقاسات أو الجمهور المستهدف..."></textarea>
        </div>

        <button type="submit" id="submitBtn">حفظ النموذج وتقييمه في قاعدة البيانات</button>
        <div id="formStatus" class="status"></div>
      </form>
    </div>

    <div class="card">
      <h2>النماذج الاختبارية المحفوظة</h2>
      <div id="testsList"><p>جاري تحميل النماذج...</p></div>
    </div>
  </div>

  <script>
    var currentImageBase64 = '';
    var loadedTestsMap = {};

    function handleImageChange(e) {
      var file = e.target.files && e.target.files[0];
      var wrap = document.getElementById('imgPreviewWrap');
      var img = document.getElementById('imgPreview');
      var info = document.getElementById('imgInfo');
      if (!file) { currentImageBase64 = ''; wrap.style.display = 'none'; return; }
      var reader = new FileReader();
      reader.onload = function(ev) {
        currentImageBase64 = String(ev.target.result || '');
        img.src = currentImageBase64;
        info.textContent = file.name + ' (' + Math.round(file.size / 1024) + ' KB)';
        wrap.style.display = 'flex';
      };
      reader.readAsDataURL(file);
    }

    function updateSim() {
      var cost = parseFloat(document.getElementById('unit_cost').value) || 0;
      var price = parseFloat(document.getElementById('proposed_price').value) || 0;
      var budgetInput = parseFloat(document.getElementById('ad_budget').value);
      var budget = (!isNaN(budgetInput) && budgetInput > 0) ? budgetInput : 500;
      var profit = price - cost;
      var margin = price > 0 ? ((profit / price) * 100) : 0;
      var reach = Math.round((budget / 45) * 1000);
      var priceFactor = price > 5000 ? 0.65 : price > 1500 ? 0.85 : 1.0;
      var marginFactor = margin >= 35 ? 1.15 : margin >= 15 ? 1.0 : 0.7;
      var orders = Math.max(0, Math.round((budget / 140) * priceFactor * marginFactor));
      document.getElementById('calcProfit').textContent = profit.toFixed(2) + ' ج.م';
      document.getElementById('calcMargin').textContent = margin.toFixed(2) + '%';
      document.getElementById('calcReach').textContent = reach.toLocaleString();
      document.getElementById('calcOrders').textContent = orders + ' طلب';
    }

    async function checkHealth() {
      var el = document.getElementById('healthStatus');
      el.textContent = 'جاري الفحص...';
      try {
        var r = await fetch('/api/health');
        var data = await r.json();
        el.textContent = data.ok ? 'متصل بنجاح بقاعدة البيانات!' : ('خطأ: ' + data.error);
      } catch (e) { el.textContent = 'تعذر الوصول للسيرفر'; }
    }

    function exportPdfReport(id) {
      var t = loadedTestsMap[id];
      if (!t) return;
      var win = window.open('', '_blank', 'width=820,height=900');
      if (!win) { alert('يرجى السماح بفتح النوافذ المنبثقة لتصدير تقرير PDF'); return; }

      var title = escapeHtml(t.product_name || t.category || 'نموذج اختباري');
      var category = escapeHtml(t.category || 'عام');
      var phone = escapeHtml(t.phone || '');
      var cost = Number(t.unit_cost || 0).toFixed(2);
      var price = Number(t.proposed_price || 0).toFixed(2);
      var profit = Number(t.profit_per_unit || 0).toFixed(2);
      var margin = Number(t.margin_pct || 0).toFixed(2);
      var fee = Number(t.test_fee || 50).toFixed(2);
      var budget = Number(t.ad_budget || 500).toFixed(2);
      var reach = Number(t.est_reach || 0).toLocaleString();
      var orders = Number(t.est_orders || 0);
      var review = formatMultilineHtml(t.image_review || 'لا يوجد تقييم مسجل');
      var notes = formatMultilineHtml(t.notes || 'لا توجد ملاحظات إضافية');
      var imgHtml = t.image_data ? '<img src="' + t.image_data + '" style="max-width:210px;max-height:210px;border-radius:10px;border:1px solid #c69c6d;object-fit:cover;" />' : '<div style="padding:16px;border:1px dashed #c69c6d;border-radius:8px;color:#555;">لا توجد صورة مرفقة</div>';

      var parts = [
        '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8" /><title>تقرير - ' + title + '</title>',
        '<style>body{font-family:Tahoma,Arial,sans-serif;margin:28px;color:#163829;background:#fff;}.banner{background:#0f291e;color:#e6c29f;padding:18px 22px;border-radius:12px;border:2px solid #c69c6d;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;}.banner h1{margin:0;font-size:20px;}.banner span{font-size:12px;color:#f3dcc0;}.sec{margin-top:20px;border:1px solid #d7c3a5;border-radius:10px;padding:16px;background:#fcfaf6;}.sec h2{margin:0 0 12px;font-size:15px;color:#0f291e;border-bottom:1px solid #e5d5bc;padding-bottom:6px;}.top-flex{display:flex;gap:18px;align-items:flex-start;flex-wrap:wrap;}.kv-grid{display:grid;grid-template-columns:repeat(3,minmax(150px,1fr));gap:10px;margin-top:10px;}.kv{background:#fff;border:1px solid #e5d5bc;border-radius:8px;padding:10px;}.kv .k{font-size:11px;color:#5b6d65;}.kv .v{font-size:14px;font-weight:bold;color:#0f291e;margin-top:4px;}.print-bar{margin-bottom:16px;text-align:left;}.print-bar button{background:#0f291e;color:#e6c29f;border:1px solid #c69c6d;padding:8px 16px;border-radius:8px;cursor:pointer;font-weight:bold;}@media print{.print-bar{display:none;}body{margin:12px;}}</style></head><body>',
        '<div class="print-bar"><button onclick="window.print()">حفظ / طباعة PDF</button></div>',
        '<div class="banner"><div><h1>TEST PRODUCT BY MEGA</h1><div>تقرير الاختبار الافتراضي للمنتج وتحليل الجدوى والطلب</div></div><span>رسوم النموذج الاختباري: ' + fee + ' ج.م</span></div>',
        '<div class="sec"><h2>بيانات المنتج والصورة</h2><div class="top-flex">' + imgHtml + '<div style="flex:1;min-width:220px;"><p><strong>اسم المنتج:</strong> ' + title + '</p><p><strong>التصنيف:</strong> ' + category + '</p><p><strong>رقم الهاتف:</strong> ' + phone + '</p><p><strong>ملاحظات:</strong> ' + notes + '</p></div></div></div>',
        '<div class="sec"><h2>التسعير والهوامش ومحاكاة الطلب</h2><div class="kv-grid"><div class="kv"><div class="k">تكلفة الوحدة</div><div class="v">' + cost + ' ج.م</div></div><div class="kv"><div class="k">السعر المقترح</div><div class="v">' + price + ' ج.م</div></div><div class="kv"><div class="k">ربح الوحدة</div><div class="v">' + profit + ' ج.م</div></div><div class="kv"><div class="k">هامش الربح</div><div class="v">' + margin + '%</div></div><div class="kv"><div class="k">ميزانية الحملة</div><div class="v">' + budget + ' ج.م</div></div><div class="kv"><div class="k">الوصول / الطلب المتوقع</div><div class="v">' + reach + ' | ' + orders + ' طلب</div></div></div></div>',
        '<div class="sec"><h2>التقييم البصري والتوصيات</h2><div style="line-height:1.8;">' + review + '</div></div>',
        '<script>setTimeout(function(){try{window.print();}catch(e){}},350);</' + 'script></body></html>'
      ];

      win.document.write(parts.join(''));
      win.document.close();
    }

    async function loadTests() {
      var listEl = document.getElementById('testsList');
      try {
        var r = await fetch('/api/tests');
        var data = await r.json();
        if (!data.ok) { listEl.innerHTML = '<p>تعذر تحميل النماذج: ' + escapeHtml(data.error) + '</p>'; return; }
        if (!data.tests.length) { listEl.innerHTML = '<p>لا توجد نماذج محفوظة بعد. أضف أول نموذج بالأعلى.</p>'; return; }
        loadedTestsMap = {};
        data.tests.forEach(function(t) { loadedTestsMap[t.id] = t; });

        listEl.innerHTML = data.tests.map(function(t) {
          var thumbHtml = t.image_data ? '<img class="test-thumb" src="' + t.image_data + '" alt="صورة المنتج" />' : '';
          var reviewHtml = t.image_review ? '<div class="review-box">' + formatMultilineHtml(t.image_review) + '</div>' : '';
          var notesHtml = t.notes ? '<p style="margin-top:8px;">' + formatMultilineHtml(t.notes) + '</p>' : '';
          return '<div class="test-item"><div class="test-row">' + thumbHtml + '<div class="test-body"><div class="test-top"><span class="test-name">' + escapeHtml(t.product_name || t.category) + '</span><span class="test-meta">' + escapeHtml(t.category || 'عام') + ' • هاتف: ' + escapeHtml(t.phone || '') + ' • ' + escapeHtml(t.status || '') + ' • رسوم الاختبار: ' + Number(t.test_fee || 50).toFixed(0) + ' ج.م</span></div><div class="test-stats"><span>التكلفة: <strong>' + Number(t.unit_cost || 0).toFixed(2) + ' ج.م</strong></span><span>السعر المقترح: <strong>' + Number(t.proposed_price || 0).toFixed(2) + ' ج.م</strong></span><span>الربح/وحدة: <strong>' + Number(t.profit_per_unit || 0).toFixed(2) + ' ج.م</strong></span><span>الهامش: <strong>' + Number(t.margin_pct || 0).toFixed(2) + '%</strong></span><span>الوصول: <strong>' + Number(t.est_reach || 0).toLocaleString() + '</strong></span><span>الطلب المتوقع: <strong>' + Number(t.est_orders || 0) + ' طلب</strong></span></div>' + reviewHtml + notesHtml + '<div class="actions-row"><button class="pdf-btn" onclick="exportPdfReport(' + Number(t.id) + ')">تصدير تقرير PDF</button></div></div></div></div>';
        }).join('');
      } catch (e) { listEl.innerHTML = '<p>حدث خطأ أثناء جلب البيانات: ' + escapeHtml(e && e.message ? e.message : '') + '</p>'; }
    }

    async function saveTest(e) {
      e.preventDefault();
      var btn = document.getElementById('submitBtn');
      var statusEl = document.getElementById('formStatus');
      btn.disabled = true;
      statusEl.textContent = 'جاري الحفظ والتقييم في Supabase...';
      var payload = {
        phone: document.getElementById('phone').value,
        product_name: document.getElementById('product_name').value,
        category: document.getElementById('category').value,
        unit_cost: document.getElementById('unit_cost').value,
        proposed_price: document.getElementById('proposed_price').value,
        ad_budget: document.getElementById('ad_budget').value,
        notes: document.getElementById('notes').value,
        image_data: currentImageBase64
      };
      try {
        var r = await fetch('/api/tests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        var data = await r.json();
        if (!data.ok) { statusEl.textContent = 'خطأ: ' + data.error; }
        else {
          statusEl.textContent = 'تم حفظ النموذج وتقييمه بنجاح!';
          document.getElementById('testForm').reset();
          currentImageBase64 = '';
          document.getElementById('imgPreviewWrap').style.display = 'none';
          updateSim();
          await loadTests();
        }
      } catch (err) { statusEl.textContent = 'تعذر إرسال البيانات للسيرفر'; }
      finally { btn.disabled = false; }
    }

    function escapeHtml(str) {
      return String(str).replace(/[&<>"']/g, function(m) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
      });
    }

    function formatMultilineHtml(str) {
      return escapeHtml(str).replace(/\r?\n/g, '<br>');
    }

    updateSim();
    loadTests();
  </script>
</body>
</html>`;

app.get('/', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(HTML_PAGE);
});

if (!process.env.VERCEL) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log('TEST PRODUCT BY MEGA server running on port', PORT);
  });
}

module.exports = app;
```[cite: 4, 5]

### خطوات التحميل والاختبار
1. افتح `server.js` في GitHub، امسح الكود القديم، الصق الكود الجديد ده بالكامل، واضغط **Commit changes**[cite: 5].
2. استنى النشر على Vercel يخلص، وافتح الموقع وعمل `Ctrl + F5`[cite: 5].
3. أضف منتج جديد وصدّر الـ PDF، وهتبان النتيجة قدامك مباشرة من غير أي لبس[cite: 4, 5].
