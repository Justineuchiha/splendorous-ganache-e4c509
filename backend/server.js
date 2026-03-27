const express = require('express');
const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DATA_DIR = path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const isProduction = process.env.NODE_ENV === 'production';
const SESSION_SECRET = process.env.SESSION_SECRET || 'change-this-session-secret';

const FALLBACK_IMAGE = 'https://images.unsplash.com/photo-1544025162-d76694265947?auto=format&fit=crop&w=700&q=80';
const defaultProducts = [
  { id: 1, name: 'Beef Pares Classic', price: 95, image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=700&q=80', category: 'Meals', description: 'Tender beef in sweet-savory pares sauce.' },
  { id: 2, name: 'Lechon Kawali Rice', price: 145, image: 'https://images.unsplash.com/photo-1515003197210-e0cd71810b5f?auto=format&fit=crop&w=700&q=80', category: 'Meals', description: 'Crispy pork belly served with rice.' },
  { id: 3, name: 'Extra Rice', price: 20, image: 'https://images.unsplash.com/photo-1536304993881-ff6e9eefa2a6?auto=format&fit=crop&w=700&q=80', category: 'Add-ons', description: 'Steamed jasmine rice.' }
];

const LOGIN_ATTEMPTS = new Map();
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 10 * 60 * 1000;

const roleSecrets = {
  Admin: process.env.ADMIN_PASSCODE || '1234',
  Kitchen: process.env.KITCHEN_PASSCODE || '5678'
};

if (!isProduction && (!process.env.ADMIN_PASSCODE || !process.env.KITCHEN_PASSCODE)) {
  console.warn('WARNING: Using default passcodes. Set ADMIN_PASSCODE and KITCHEN_PASSCODE for production.');
}

let state = {
  transactions: [],
  inventory: {},
  products: defaultProducts
};

function setSecurityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com; media-src 'self' https://assets.mixkit.co; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; upgrade-insecure-requests");

  if (isProduction) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  next();
}

function parseClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }

  return req.ip || req.socket.remoteAddress || 'unknown';
}

function tooManyAttempts(ip) {
  const now = Date.now();
  const record = LOGIN_ATTEMPTS.get(ip);

  if (!record) {
    return false;
  }

  if (now - record.firstAttemptAt > WINDOW_MS) {
    LOGIN_ATTEMPTS.delete(ip);
    return false;
  }

  return record.count >= MAX_ATTEMPTS;
}

function recordAttempt(ip, success) {
  if (success) {
    LOGIN_ATTEMPTS.delete(ip);
    return;
  }

  const now = Date.now();
  const existing = LOGIN_ATTEMPTS.get(ip);

  if (!existing || now - existing.firstAttemptAt > WINDOW_MS) {
    LOGIN_ATTEMPTS.set(ip, { count: 1, firstAttemptAt: now });
    return;
  }

  existing.count += 1;
  LOGIN_ATTEMPTS.set(ip, existing);
}

function safeCompare(input, secret) {
  const inputBuffer = Buffer.from(String(input));
  const secretBuffer = Buffer.from(String(secret));

  if (inputBuffer.length !== secretBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(inputBuffer, secretBuffer);
}

function base64Url(value) {
  return Buffer.from(value).toString('base64url');
}

function signValue(value) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(value).digest('base64url');
}

function parseCookies(req) {
  const raw = req.headers.cookie;
  if (!raw) return {};

  return raw.split(';').reduce((acc, pair) => {
    const [key, ...rest] = pair.trim().split('=');
    if (!key) {
      return acc;
    }

    try {
      acc[key] = decodeURIComponent(rest.join('='));
    } catch (error) {
      acc[key] = rest.join('=');
    }
    return acc;
  }, {});
}

function createSessionToken(role) {
  const exp = Date.now() + (8 * 60 * 60 * 1000);
  const payload = base64Url(JSON.stringify({ role, exp }));
  const sig = signValue(payload);
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return null;
  }

  const [payload, sig] = token.split('.');
  const expectedSig = signValue(payload);
  const isSigValid = safeCompare(sig, expectedSig);
  if (!isSigValid) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!decoded || !decoded.role || !decoded.exp || decoded.exp < Date.now()) {
      return null;
    }
    return decoded;
  } catch (error) {
    return null;
  }
}

function requireRole(allowedRole) {
  return (req, res, next) => {
    const cookies = parseCookies(req);
    const session = verifySessionToken(cookies.fmb_session);

    if (!session || session.role !== allowedRole) {
      return res.redirect('/');
    }

    return next();
  };
}

function requireRoleApi(allowedRole) {
  return (req, res, next) => {
    const cookies = parseCookies(req);
    const session = verifySessionToken(cookies.fmb_session);

    if (!session || session.role !== allowedRole) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }

    return next();
  };
}

function normalizeProduct(product, index = 0) {
  const id = Number(product.id);
  const name = String(product.name || '').trim();
  const price = Number(product.price);
  const image = String(product.image || FALLBACK_IMAGE).trim() || FALLBACK_IMAGE;
  const category = String(product.category || 'Uncategorized').trim() || 'Uncategorized';
  const description = String(product.description || '').trim();

  if (!name || !Number.isFinite(price) || price <= 0) {
    return null;
  }

  return {
    id: Number.isFinite(id) && id > 0 ? id : index + 1,
    name,
    price: Number(price.toFixed(2)),
    image,
    category,
    description
  };
}

function normalizeState(input) {
  const transactions = Array.isArray(input.transactions) ? input.transactions : [];
  const inventory = input.inventory && typeof input.inventory === 'object' ? input.inventory : {};
  const sourceProducts = Array.isArray(input.products) && input.products.length > 0 ? input.products : defaultProducts;
  const products = sourceProducts.map((p, index) => normalizeProduct(p, index)).filter(Boolean);

  return {
    transactions,
    inventory,
    products: products.length > 0 ? products : defaultProducts
  };
}

async function persistState() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

async function loadStateFromDisk() {
  try {
    const raw = await fs.readFile(STATE_FILE, 'utf8');
    state = normalizeState(JSON.parse(raw));
  } catch (error) {
    state = normalizeState({});
    await persistState();
  }
}

app.disable('x-powered-by');
app.use(setSecurityHeaders);
app.use(express.json({ limit: '10mb' }));
app.use(express.static(PUBLIC_DIR, {
  extensions: ['html'],
  index: 'index.html',
  maxAge: isProduction ? '1d' : 0
}));

app.get('/', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.get('/kiosk', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'kiosk.html'));
});

app.get('/admin', requireRole('Admin'), (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

app.get('/kitchen', requireRole('Kitchen'), (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'kitchen.html'));
});

app.get('/display', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'display.html'));
});

app.get('/inventory', requireRole('Admin'), (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'inventory.html'));
});

app.get('/api/state', (req, res) => {
  res.json({ ok: true, state });
});

app.get('/api/products', (req, res) => {
  res.json({ ok: true, products: state.products });
});

app.post('/api/products', requireRoleApi('Admin'), async (req, res) => {
  const nextId = state.products.reduce((max, p) => Math.max(max, Number(p.id) || 0), 0) + 1;
  const normalized = normalizeProduct({ ...req.body, id: nextId }, nextId - 1);
  if (!normalized) {
    return res.status(400).json({ ok: false, error: 'Invalid product payload.' });
  }

  state.products.push(normalized);
  await persistState();
  return res.status(201).json({ ok: true, product: normalized });
});

app.delete('/api/products/:id', requireRoleApi('Admin'), async (req, res) => {
  const id = Number(req.params.id);
  const before = state.products.length;
  state.products = state.products.filter((p) => Number(p.id) !== id);
  if (state.products.length === before) {
    return res.status(404).json({ ok: false, error: 'Product not found.' });
  }

  await persistState();
  return res.json({ ok: true });
});

app.post('/api/inventory', requireRoleApi('Admin'), async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const qty = Number(req.body?.qty);

  if (!name || !Number.isFinite(qty) || qty <= 0) {
    return res.status(400).json({ ok: false, error: 'Invalid inventory payload.' });
  }

  state.inventory[name] = (Number(state.inventory[name]) || 0) + qty;
  await persistState();
  return res.json({ ok: true, inventory: state.inventory });
});

app.delete('/api/inventory/:name', requireRoleApi('Admin'), async (req, res) => {
  const name = String(req.params.name || '').trim();
  if (!name) {
    return res.status(400).json({ ok: false, error: 'Invalid inventory item name.' });
  }

  delete state.inventory[name];
  await persistState();
  return res.json({ ok: true, inventory: state.inventory });
});

app.get('/api/orders', (req, res) => {
  res.json({ ok: true, transactions: state.transactions });
});

app.post('/api/orders', async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const normalizedItems = items
    .map((item) => ({
      id: Number(item.id) || 0,
      name: String(item.name || '').trim(),
      price: Number(item.price) || 0,
      qty: Math.max(1, Number(item.qty) || 1),
      category: String(item.category || 'Uncategorized')
    }))
    .filter((item) => item.name && item.price > 0);

  if (normalizedItems.length === 0) {
    return res.status(400).json({ ok: false, error: 'Order items are required.' });
  }

  const total = normalizedItems.reduce((sum, item) => sum + (item.price * item.qty), 0);
  const order = {
    id: 'ORD-' + Date.now(),
    items: normalizedItems,
    total: Number(total.toFixed(2)),
    status: 'Pending',
    time: new Date().toLocaleTimeString('en-PH')
  };

  // Decrease inventory based on ordered quantities when matching stock item exists.
  for (const item of normalizedItems) {
    const orderedQty = Math.max(1, Number(item.qty) || 1);
    const exactKey = Object.prototype.hasOwnProperty.call(state.inventory, item.name) ? item.name : null;
    const caseInsensitiveKey = exactKey
      ? exactKey
      : Object.keys(state.inventory).find((key) => key.toLowerCase() === item.name.toLowerCase()) || null;
    const inventoryKey = caseInsensitiveKey;

    if (!inventoryKey) {
      continue;
    }

    const current = Number(state.inventory[inventoryKey]) || 0;
    state.inventory[inventoryKey] = Math.max(0, current - orderedQty);
  }

  state.transactions.push(order);
  await persistState();
  return res.status(201).json({ ok: true, order });
});

app.patch('/api/orders/:id/status', requireRoleApi('Kitchen'), async (req, res) => {
  const orderId = String(req.params.id || '');
  const nextStatus = String(req.body?.status || '').trim();
  if (!orderId || !nextStatus) {
    return res.status(400).json({ ok: false, error: 'Invalid status payload.' });
  }

  const order = state.transactions.find((tx) => tx.id === orderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: 'Order not found.' });
  }

  order.status = nextStatus;
  await persistState();
  return res.json({ ok: true, order });
});

app.post('/api/transactions/reset', requireRoleApi('Admin'), async (req, res) => {
  state.transactions = [];
  await persistState();
  return res.json({ ok: true });
});

app.post('/api/login', (req, res) => {
  const { role, passcode } = req.body || {};
  const ip = parseClientIp(req);

  if (tooManyAttempts(ip)) {
    return res.status(429).json({ ok: false, error: 'Too many attempts. Try again later.' });
  }

  if (!role || !Object.hasOwn(roleSecrets, role) || typeof passcode !== 'string') {
    recordAttempt(ip, false);
    return res.status(400).json({ ok: false, error: 'Invalid login request.' });
  }

  const isValid = safeCompare(passcode, roleSecrets[role]);
  recordAttempt(ip, isValid);

  if (!isValid) {
    return res.status(401).json({ ok: false, error: 'Incorrect passcode.' });
  }

  const sessionToken = createSessionToken(role);
  res.setHeader(
    'Set-Cookie',
    `fmb_session=${sessionToken}; HttpOnly; Path=/; Max-Age=28800; SameSite=Strict${isProduction ? '; Secure' : ''}`
  );

  return res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  res.setHeader(
    'Set-Cookie',
    `fmb_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Strict${isProduction ? '; Secure' : ''}`
  );
  return res.json({ ok: true });
});

app.use((req, res) => {
  res.status(404).json({ ok: false, error: 'Not found' });
});

app.use((error, req, res, next) => {
  if (error && error.type === 'entity.too.large') {
    return res.status(413).json({ ok: false, error: 'Payload too large. Use an image under 5MB.' });
  }

  console.error('Unhandled error:', error);
  res.status(500).json({ ok: false, error: 'Internal server error' });
});

loadStateFromDisk().then(() => {
  app.listen(PORT, () => {
    console.log('--- FMB SYSTEM ACTIVE ---');
    console.log('Home:    http://localhost:' + PORT + '/');
    console.log('Kiosk:   http://localhost:' + PORT + '/kiosk');
    console.log('Admin:   http://localhost:' + PORT + '/admin');
    console.log('Kitchen: http://localhost:' + PORT + '/kitchen');
    console.log('Display: http://localhost:' + PORT + '/display');
    console.log('Inv:     http://localhost:' + PORT + '/inventory');
  });
}).catch((error) => {
  console.error('Failed to boot server:', error);
  process.exit(1);
});
