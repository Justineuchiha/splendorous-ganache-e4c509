const menu = [{id:1, name:'Beef Pares', price:95}, {id:2, name:'Lechon Kawali', price:145}];
const tray = [];
const grid = document.getElementById('grid');
grid.innerHTML = menu.map(m => `
    <div onclick="add(${m.id})" class="bg-white p-6 rounded-3xl border cursor-pointer hover:shadow-lg">
        <h3 class="font-bold">${m.name}</h3>
        <p class="text-orange-600 font-black">₱${m.price}</p>
    </div>
`).join('');

window.add = (id) => {
    const item = menu.find(i => i.id === id);
    tray.push(item);
    document.getElementById('tray').innerHTML = tray.map(t => `<p>${t.name} - ₱${t.price}</p>`).join('');
    document.getElementById('total').innerText = tray.reduce((a, b) => a + b.price, 0);
};