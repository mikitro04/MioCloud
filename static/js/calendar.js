// Icona del calendario con mese e giorno di oggi disegnati sopra (calcolati ogni volta che viene creata)
function calendarIcon(sizeClass = 'w-8 h-8') {
    const today = new Date();
    const month = today.toLocaleDateString('it-IT', { month: 'short' }).replace('.', '').toUpperCase();
    return `<span class="cal-icon ${sizeClass}" title="${escapeHtml(today.toLocaleDateString('it-IT', { dateStyle: 'full' }))}">
                ${iconImg('calendar.webp', 'w-full h-full')}
                <span class="cal-icon-month">${escapeHtml(month)}</span>
                <span class="cal-icon-day">${today.getDate()}</span>
            </span>`;
}
