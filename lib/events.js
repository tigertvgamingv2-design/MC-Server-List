// Site-wide event bus: the shop/payments/voting announce what happened,
// notifications (email, Discord) listen. Listener errors never break a request.
const { EventEmitter } = require('events');

const bus = new EventEmitter();
bus.setMaxListeners(50);

function emit(name, payload) {
  for (const fn of bus.listeners(name)) {
    try {
      const r = fn(payload);
      if (r && typeof r.catch === 'function') r.catch(err => console.error(`[events] ${name}:`, err.message));
    } catch (err) {
      console.error(`[events] ${name}:`, err.message);
    }
  }
}

module.exports = { on: (name, fn) => bus.on(name, fn), emit };
