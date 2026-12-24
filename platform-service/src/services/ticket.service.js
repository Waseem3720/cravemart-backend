const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { isUuid } = require('../utils/normalize');
const { isPlatformAdmin, actorTypeFor } = require('../utils/actors');
const { cleanText } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const ticketModel = require('../models/ticket.model');
const identityClient = require('./identity.client');

const TICKET_STATUSES = ['open', 'pending', 'resolved', 'closed'];
const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'];

function senderTypeFor(auth) {
  return actorTypeFor(auth);
}

function assertTicketAccess(auth, ticket) {
  if (isPlatformAdmin(auth)) return;
  if (!auth) throw HttpError.forbidden();
  if (auth.actorType === 'user') {
    if (auth.storeId && ticket.store_id === auth.storeId) return;
    throw HttpError.notFound('Ticket not found.');
  }
  const sender = senderTypeFor(auth);
  if (sender && ticket.created_by_type === sender && ticket.created_by_id === auth.id) return;
  throw HttpError.notFound('Ticket not found.');
}

async function loadTicket(id, client) {
  const ticket = await ticketModel.findById(id, client);
  if (!ticket) throw HttpError.notFound('Ticket not found.');
  const messages = await ticketModel.listMessages(id, client);
  return { ...ticket, messages };
}

async function createTicket(auth, payload = {}) {
  const subject = cleanText(payload.subject, 200);
  if (!subject) throw HttpError.badRequest('subject is required.');
  const body = cleanText(payload.body, 5000);
  if (!body) throw HttpError.badRequest('body is required.');

  const admin = isPlatformAdmin(auth);
  const sender = senderTypeFor(auth);
  if (!sender) throw HttpError.forbidden('This account type cannot open a support ticket.');

  const assignedTo = payload.assigned_to ? String(payload.assigned_to) : null;
  if (admin && assignedTo && !isUuid(assignedTo)) {
    throw HttpError.badRequest('assigned_to must be a valid id.');
  }

  let storeId = admin ? payload.store_id || null : auth.storeId || null;
  if (admin && storeId) {
    if (!isUuid(storeId)) throw HttpError.badRequest('store_id must be a valid id.');
    try {
      await identityClient.getStore(storeId);
    } catch (err) {
      if (err.status === 404) throw new HttpError(400, 'STORE_NOT_FOUND', 'Store not found.');
      throw err;
    }
  }

  return db.withTransaction(async (client) => {
    const ticket = await ticketModel.create(
      {
        store_id: storeId,
        subject,
        category: cleanText(payload.category, 80),
        priority: payload.priority || 'normal',
        status: 'open',
        created_by_type: sender,
        created_by_id: auth.id || null,
        assigned_to: admin ? assignedTo : null,
      },
      client
    );
    const message = await ticketModel.addMessage(
      {
        ticket_id: ticket.id,
        sender_type: sender,
        sender_id: auth.id || null,
        body,
      },
      client
    );
    return { ...ticket, messages: [message] };
  });
}

async function listTickets(auth, query = {}) {
  const admin = isPlatformAdmin(auth);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const filters = {
    status: query.status || null,
    priority: query.priority || null,
    search: query.search ? String(query.search).trim() : null,
    limit,
    offset,
  };
  if (admin) {
    filters.storeId = query.store_id || null;
    filters.assignedTo = query.assigned_to || null;
  } else if (auth && auth.actorType === 'user') {
    if (!auth.storeId) {
      throw new HttpError(403, 'STORE_REQUIRED', 'This route needs a store account.');
    }
    filters.storeId = auth.storeId;
  } else {
    filters.createdByType = senderTypeFor(auth);
    filters.createdById = auth.id;
  }
  const { rows, total } = await ticketModel.list(filters);
  return paginated(rows, total, page, limit);
}

async function getTicket(auth, id) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const ticket = await ticketModel.findById(id);
  if (!ticket) throw HttpError.notFound('Ticket not found.');
  assertTicketAccess(auth, ticket);
  const messages = await ticketModel.listMessages(id);
  return { ...ticket, messages };
}

async function updateTicket(auth, id, payload = {}) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const ticket = await ticketModel.findById(id);
  if (!ticket) throw HttpError.notFound('Ticket not found.');

  const patch = {};
  if (payload.subject !== undefined) {
    const subject = cleanText(payload.subject, 200);
    if (!subject) throw HttpError.badRequest('subject must not be empty.');
    patch.subject = subject;
  }
  if (payload.category !== undefined) patch.category = cleanText(payload.category, 80);
  if (payload.priority !== undefined) {
    if (!TICKET_PRIORITIES.includes(payload.priority)) {
      throw HttpError.badRequest(`priority must be one of: ${TICKET_PRIORITIES.join(', ')}.`);
    }
    patch.priority = payload.priority;
  }
  if (payload.status !== undefined) {
    if (!TICKET_STATUSES.includes(payload.status)) {
      throw HttpError.badRequest(`status must be one of: ${TICKET_STATUSES.join(', ')}.`);
    }
    patch.status = payload.status;
  }
  if (payload.assigned_to !== undefined) {
    if (payload.assigned_to === null || payload.assigned_to === '') {
      patch.assigned_to = null;
    } else {
      if (!isUuid(payload.assigned_to)) throw HttpError.badRequest('assigned_to must be a valid id.');
      patch.assigned_to = payload.assigned_to;
    }
  }
  if (Object.keys(patch).length === 0) {
    throw HttpError.badRequest('Provide at least one ticket field to change.');
  }
  const updated = await ticketModel.update(id, patch);
  const messages = await ticketModel.listMessages(id);
  return { ...updated, messages };
}

async function addMessage(auth, id, payload = {}) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const body = cleanText(payload.body, 5000);
  if (!body) throw HttpError.badRequest('body is required.');
  const ticket = await ticketModel.findById(id);
  if (!ticket) throw HttpError.notFound('Ticket not found.');
  assertTicketAccess(auth, ticket);
  if (ticket.status === 'closed') {
    throw new HttpError(409, 'TICKET_CLOSED', 'This ticket is closed.');
  }

  return db.withTransaction(async (client) => {
    const message = await ticketModel.addMessage(
      {
        ticket_id: ticket.id,
        sender_type: senderTypeFor(auth),
        sender_id: auth.id || null,
        body,
      },
      client
    );
    let status = ticket.status;
    if (status === 'resolved') {
      // A reply reopens a resolved ticket.
      status = 'open';
      await ticketModel.update(ticket.id, { status }, client);
    } else {
      await ticketModel.touch(ticket.id, client);
    }
    return { ticket_id: ticket.id, status, message };
  });
}

async function closeTicket(auth, id) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const ticket = await ticketModel.findById(id);
  if (!ticket) throw HttpError.notFound('Ticket not found.');
  assertTicketAccess(auth, ticket);
  if (ticket.status === 'closed') {
    throw new HttpError(409, 'INVALID_STATUS', 'This ticket is already closed.');
  }
  const updated = await ticketModel.update(id, { status: 'closed' });
  const messages = await ticketModel.listMessages(id);
  return { ...updated, messages };
}

module.exports = {
  TICKET_STATUSES,
  TICKET_PRIORITIES,
  createTicket,
  listTickets,
  getTicket,
  updateTicket,
  addMessage,
  closeTicket,
};
