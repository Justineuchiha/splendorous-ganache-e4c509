const fs = require('fs');
const path = require('path');

const files = {
    // 1. KITCHEN VIEW (Para sa Kusina)
    'public/kitchen.html': `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>FMB Kitchen | Pending Orders</title>
    <script src="https://cdn.tailwindcss.com"></script>
    <style>
        @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@300;500;700&display=swap');
        body { font-family: 'Space+Grotesk', sans-serif; background: #0f172a; color: white; }
        .order-card { background: #1e293b; border-left: 8px solid #f59e0b; transition: 0.3s; }
        .serving { border-left-color: #10b981; opacity: 0.5; }
    </style>
</head>
<body class="p-6">
    <div class="flex justify-between items-center mb-8">
        <h1 class="text-3xl font-bold text-orange-400">KITCHEN ORDERS</h1>
        <div id="status" class="bg-green-500/20 text-green-400 px-4 py-1 rounded-full text-sm">Live Connection Active</div>
    </div>

    <div id="orders-grid" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        <!-- Orders will pop up here -->
    </div>

    <script>
        let state = JSON.parse(localStorage.getItem('fmb_state')) || { transactions: [] };

        function renderKitchen() {
            const grid = document.getElementById('orders-grid');
            // Filter only pending or preparing orders
            const pendingOrders = state.transactions.filter(t => t.status !== 'Completed');
            
            if (pendingOrders.length === 0) {
                grid.innerHTML = '<div class="col-span-full text-center py-20 text-slate-500 text-xl text-italic text-slate-500">No pending orders. Chill muna! ☕</div>';
                return;
            }

            grid.innerHTML = pendingOrders.map(order => \`
                <div class="order-card p-6 rounded-xl \${order.status === 'Serving' ? 'serving' : ''}">
                    <div class="flex justify-between mb-4">
                        <span class="text-slate-400 text-sm">#\${order.id.slice(-4)}</span>
                        <span class="bg-orange-500 text-black px-2 py-0.5 rounded text-xs font-bold">\${order.status}</span>
                    </div>
                    <div class="space-y-2 mb-6">
                        \${order.items.map(item => \`
                            <div class="flex justify-between border-b border-slate-700 pb-1">
                                <span class="font-medium">\${item.name}</span>
                                <span class="text-orange-400">x\${item.qty || 1}</span>
                            </div>
                        \`).join('')}
                    </div>
                    <button onclick="completeOrder('\${order.id}')" class="w-full bg-green-600 hover:bg-green-500 py-3 rounded-lg font-bold transition">
                        MARK AS SERVED
                    </button>
                </div>
            \`).join('');
        }

        window.completeOrder = (id) => {
            const idx = state.transactions.findIndex(t => t.id === id);
            if (idx !== -1) {
                state.transactions[idx].status = 'Completed';
                localStorage.setItem('fmb_state', JSON.stringify(state));
                renderKitchen();
            }
        };

        // Sync with local storage every 2 seconds
        setInterval(() => {
            const latestData = localStorage.getItem('fmb_state');
            if (latestData) {
                state = JSON.parse(latestData);
                renderKitchen();
            }
        }, 2000);

        renderKitchen();
    </script>
</body>
</html>`,

    // 2. Updated SERVER logic to handle simple "Live" state
    'backend/server.js': `
const express = require('express');
const path = require('path');
const app = express();
const PORT = 3000;

app.use(express.static('public'));
app.use(express.json());

// Routes for different views
app.get('/kiosk', (req, res) => res.sendFile(path.join(__dirname, '../public/kiosk.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, '../public/admin.html')));
app.get('/kitchen', (req, res) => res.sendFile(path.join(__dirname, '../public/kitchen.html')));

app.listen(PORT, () => {
    console.log('--- FMB SYSTEM ACTIVE ---');
    console.log('Kiosk:   http://localhost:' + PORT + '/kiosk');
    console.log('Admin:   http://localhost:' + PORT + '/admin');
    console.log('Kitchen: http://localhost:' + PORT + '/kitchen');
});`
};

// WRITE FILES
Object.entries(files).forEach(([filepath, content]) => {
    const dir = path.dirname(filepath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filepath, content);
    console.log('Updated: ' + filepath);
});

console.log("\n✅ KITCHEN SYSTEM ADDED!");
console.log("Next: Try ordering from Kiosk and watch it appear in /kitchen");