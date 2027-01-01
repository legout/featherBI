-- Generates tickets.parquet next to this file. Run here: duckdb < make.sql
-- Deterministic: every value is a pure function of the row number i (no clock, no random, no network).
-- 800 tickets (i = 0 ... 799):
--   ticket_id = i + 1; opened = 2025-03-01 + (i mod 30) days
--   channel by i mod 3: Email, Chat, Phone; priority by i mod 4: Low, Medium, High, Urgent
--   status = 'Open' when i mod 10 = 0, else 'Resolved'; first_response_min = 10 + 5 * (i mod 8); csat = 1 + i mod 5
--   category by i mod 6: Billing, Login, Shipping, Bug, Account, Other; summary = one invented sentence per category
--   assignee = 'Agent 01' ... 'Agent 07' by i mod 7 (labels, not people)
--   sla_target_min by priority: Low 60, Medium 45, High 30, Urgent 30; sla_breached = first_response_min > sla_target_min
--   (the eight response times repeat with i mod 8, so a breach is exactly i mod 8 in {6, 7}: High at 40 min, Urgent at 45)
COPY (
  SELECT i + 1 AS ticket_id,
         DATE '2025-03-01' + (i % 30)::INTEGER AS opened,
         ['Email', 'Chat', 'Phone'][i % 3 + 1] AS channel,
         ['Low', 'Medium', 'High', 'Urgent'][i % 4 + 1] AS priority,
         CASE WHEN i % 10 = 0 THEN 'Open' ELSE 'Resolved' END AS status,
         10 + 5 * (i % 8) AS first_response_min,
         1 + i % 5 AS csat,
         ['Billing', 'Login', 'Shipping', 'Bug', 'Account', 'Other'][i % 6 + 1] AS category,
         ['Invoice total differs from the order confirmation',
          'Password reset link expires before it can be used',
          'Parcel marked delivered but not received',
          'Export button returns an empty file',
          'Request to change the account email address',
          'General question about opening hours'][i % 6 + 1] AS summary,
         'Agent ' || lpad((i % 7 + 1)::VARCHAR, 2, '0') AS assignee,
         [60, 45, 30, 30][i % 4 + 1] AS sla_target_min,
         10 + 5 * (i % 8) > [60, 45, 30, 30][i % 4 + 1] AS sla_breached
  FROM range(800) t(i) ORDER BY i
) TO 'tickets.parquet' (FORMAT parquet);
