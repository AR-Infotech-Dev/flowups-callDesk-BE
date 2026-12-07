import { DB_PREFIX, query } from "#config/database.js";
import { getUserCompanyId, isAdminRole, isSuperAdminRole } from "#shared/utils/role.utils.js";
import * as DashboardModel from "#modules/dashboard/dashboard.model.js";

const normalizeDate = (value) => {
  if (!value) return "";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "" : String(value).slice(0, 10);
};

const buildTicketScope = (user = {}, filter = {}) => {
  const where = [];
  const params = [];
  const companyId = getUserCompanyId(user);
  if (!isSuperAdminRole(user) && companyId) { where.push("t.company_id = ?"); params.push(companyId); }
  if (!isSuperAdminRole(user) && !isAdminRole(user) && user.adminID) { where.push("t.assignee = ?"); params.push(user.adminID); }
  const fromDate = normalizeDate(filter.from_date || filter.fromDate);
  const toDate = normalizeDate(filter.to_date || filter.toDate);
  if (fromDate) { where.push("DATE(t.created_date) >= ?"); params.push(fromDate); }
  if (toDate) { where.push("DATE(t.created_date) <= ?"); params.push(toDate); }
  return { where, params };
};

const whereSql = (conditions = []) => conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

export const getLiveTickets = async (user = {}, filter = {}) => {
  const { where, params } = buildTicketScope(user, filter);
  const rows = await query(
    `SELECT t.ticket_id, t.ticket_no, t.description, t.created_date, t.due_date,
            COALESCE(cm.company_name, '-') AS company_name, COALESCE(c.name, 'Customer') AS customer_name,
            COALESCE(p.categoryName, 'Normal') AS priority, COALESCE(s.categoryName, 'Open') AS status,
            COALESCE(a.name, 'Unassigned') AS assignee_name,
            TIMESTAMPDIFF(MINUTE, t.created_date, NOW()) AS age_minutes,
            TIMESTAMPDIFF(MINUTE, NOW(), t.due_date) AS sla_minutes
     FROM ${DB_PREFIX}tickets t
     LEFT JOIN ${DB_PREFIX}company_master cm ON cm.company_id = t.company_id
     LEFT JOIN ${DB_PREFIX}customer c ON c.customer_id = t.client_id
     LEFT JOIN ${DB_PREFIX}categories p ON p.category_id = t.ticket_priority
     LEFT JOIN ${DB_PREFIX}categories s ON s.category_id = t.ticket_status
     LEFT JOIN ${DB_PREFIX}admin a ON a.adminID = t.assignee
     ${whereSql([...where, "NOT (LOWER(COALESCE(s.categoryName, '')) LIKE '%closed%' OR t.ticket_status = 208)"])}
     ORDER BY CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END, t.due_date ASC, t.ticket_id DESC LIMIT 8`, params);
  return rows.map((row) => ({
    id: row.ticket_id, ticketNo: row.ticket_no || `Ticket #${row.ticket_id}`,
    subject: String(row.description || "No description").replace(/<[^>]*>/g, "").slice(0, 90),
    company: row.company_name, customer: row.customer_name, priority: row.priority,
    assignee: row.assignee_name, status: row.status, ageMinutes: Number(row.age_minutes || 0),
    slaMinutes: row.sla_minutes == null ? null : Number(row.sla_minutes),
  }));
};

export const getTeamWorkload = async (user = {}, filter = {}) => {
  const { where, params } = buildTicketScope(user, filter);
  const rows = await query(
    `SELECT a.adminID AS id, a.name,
            SUM(CASE WHEN LOWER(COALESCE(s.categoryName, '')) NOT LIKE '%closed%' AND t.ticket_status <> 208 THEN 1 ELSE 0 END) AS open_count,
            SUM(CASE WHEN LOWER(COALESCE(s.categoryName, '')) LIKE '%progress%' THEN 1 ELSE 0 END) AS in_progress_count,
            SUM(CASE WHEN t.due_date < NOW() AND LOWER(COALESCE(s.categoryName, '')) NOT LIKE '%closed%' AND t.ticket_status <> 208 THEN 1 ELSE 0 END) AS overdue_count
     FROM ${DB_PREFIX}tickets t INNER JOIN ${DB_PREFIX}admin a ON a.adminID = t.assignee
     LEFT JOIN ${DB_PREFIX}categories s ON s.category_id = t.ticket_status
     ${whereSql(where)} GROUP BY a.adminID, a.name ORDER BY open_count DESC, a.name ASC LIMIT 6`, params);
  return rows.map((row) => ({ id: row.id, name: row.name, open: Number(row.open_count || 0), inProgress: Number(row.in_progress_count || 0), overdue: Number(row.overdue_count || 0) }));
};

const findValue = (items, key) => Number(items.find((item) => item.key === key)?.value || 0);
const findWorkload = (items, label) => Number(items.find((item) => item.label === label)?.value || 0);

export const getDashboard2Overview = async (user = {}, filter = {}) => {
  const [base, liveTickets, teamWorkload] = await Promise.all([DashboardModel.getDashboardOverview(user, filter), getLiveTickets(user, filter), getTeamWorkload(user, filter)]);
  const baseSummary = base.summary || [];
  const workload = base.charts?.workload || [];
  const high = findWorkload(workload, "High Priority");
  const due = findWorkload(workload, "Due Today");
  const resolved = findWorkload(workload, "Resolved");
  const open = findValue(baseSummary, "tickets") || findValue(baseSummary, "myOpen");
  const amcActive = findValue(baseSummary, "amcActive");
  const amcRisk = findValue(baseSummary, "amcExpiring") + findValue(baseSummary, "amcExpired");
  let summary;
  if (isSuperAdminRole(user)) {
    const unassigned = liveTickets.filter((ticket) => ticket.assignee === "Unassigned").length;
    const slaBreaches = liveTickets.filter((ticket) => ticket.slaMinutes != null && ticket.slaMinutes < 0).length;
    summary = [
      { key: "companies", label: "Companies", value: findValue(baseSummary, "companies"), tone: "blue" }, { key: "users", label: "Active Users", value: findValue(baseSummary, "users"), tone: "green" },
      { key: "open", label: "Open Tickets", value: open, tone: "amber" }, { key: "progress", label: "Unassigned", value: unassigned, tone: "violet" },
      { key: "high", label: "SLA Breaches", value: slaBreaches, tone: "red" }, { key: "risk", label: "AMC Renewals", value: amcRisk, tone: "amber" },
    ];
  } else if (isAdminRole(user)) {
    summary = [
      { key: "open", label: "Open Tickets", value: open, tone: "blue" }, { key: "high", label: "High Priority", value: high, tone: "red" },
      { key: "due", label: "Due Today", value: due, tone: "amber" }, { key: "progress", label: "In Progress", value: teamWorkload.reduce((sum, item) => sum + item.inProgress, 0), tone: "blue" },
      { key: "amc", label: "AMC Active", value: amcActive, tone: "green" }, { key: "risk", label: "Renewals At Risk", value: amcRisk, tone: "red" },
    ];
  } else {
    summary = [
      { key: "open", label: "My Open Tickets", value: open, tone: "blue" }, { key: "high", label: "High Priority", value: high, tone: "red" },
      { key: "due", label: "Due Today", value: due, tone: "amber" }, { key: "progress", label: "In Progress", value: teamWorkload.reduce((sum, item) => sum + item.inProgress, 0), tone: "blue" },
      { key: "resolved", label: "Resolved", value: resolved, tone: "green" }, { key: "followups", label: "My Follow-ups", value: findValue(baseSummary, "quotationFollowups"), tone: "violet" },
    ];
  }
  return {
    role: user.role_slug || "employee", scope: isSuperAdminRole(user) ? "super_admin" : isAdminRole(user) ? "admin" : "employee", summary, liveTickets, teamWorkload,
    attention: [
      { key: "high", label: "High Priority", value: high, tone: "red" }, { key: "due", label: "Due Today", value: due, tone: "amber" },
      { key: "renewals", label: "AMC Renewals At Risk", value: amcRisk, tone: "red" },
      { key: "overdue", label: "Overdue Tickets", value: liveTickets.filter((ticket) => ticket.slaMinutes != null && ticket.slaMinutes < 0).length, tone: "orange" },
    ],
    charts: base.charts || {}, renewals: base.amcAlerts || [], productExpiry: base.productExpiryAlerts || [], recentActivity: base.recentActivity || [],
  };
};
