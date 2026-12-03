# Inference rules

What the wizard decides by itself from a customer file, and where it stops and asks. Scope: users, sites, groups and roles only. Source: the account-configuration review guide (2026-12-03) and three real customer files (a template filled in by the customer, an export from a Mitti account being remapped, a French staff register with five sheets). Real data is never kept in this repository: tests use fictional Acme values.

## Six rules

1. **Site or group.** A place whose records roll up is a site. A set of people who share a function, team or access is a group. A department is a group unless the customer says it is a place.
2. **A job title is not a permission.** No admin role from seniority. Roles come from what each audience must do and see.
3. **A mailbox shared by two or more people is not a person.** Nobody uses it as a login. Each person uses the employee ID, and the mailbox is kept in the user field "Shared mailbox". A person with no employee ID cannot be given a login, so they are left out and named in the file check.
4. **Never turn a department or a title into a site without asking.** Offered as a choice, never the default.
5. **Update before creating.** A rename or a membership change on an existing object comes before a new object. Removal always needs the customer's approval.
6. **Say where each inferred item came from.** Source column, the rule used, and how sure the wizard is.

## What the code infers (and the test that proves it)

| Signal in the file | Decision | Test |
|---|---|---|
| A cell value such as `ALL`, `TOUS`, `TOUS SITES`, `Tous les sites` | All-sites person, never a site | `page-inference` 1, `page-scan` |
| A column whose only value is `ALL` (header can be `ALL Acme`) | All-sites column | `page-inference` 2 |
| A column with no value at all | Ignored | `page-inference` 2 |
| `user_<hex>` in an ID column | A Mitti user ID from an export, ignored (not an employee ID) | `page-inference` 2 |
| Group cell `Name\|\|role_<hex>` | Real group of an account export: the id is removed and it is never capped | `page-inference` 2 |
| A team column with more than 30 distinct values | Not turned into groups (per column, not summed over columns) | `page-inference` 2, `page-scan` |
| Two site columns where every value of one sits under one value of the other (8 rows or more, parent has fewer values) | The parent column goes first, whatever the header words say. The page says so | `page-inference` 3 |
| A site name used at two different levels in different rows | Warning with an example. Nothing is changed | `page-inference` 4 |
| The same site name under two parents at the same level | Fine (two cities can each have a "Depot") | `page-inference` 4 |
| One email on rows of different people | Team mailbox: rule 3 | `page-inference` 5, `page-clean` |

## Known limits

- **Level order needs rows where both columns are filled.** In the remapping export, Region and Country are never filled on the same row, so the data cannot order them. The wizard cannot tell whether such columns are two alternative levels or stacked levels, and the same site written twice in two columns (old name, new name) looks like two levels. Today it only warns when a name is used at two levels.
- **Only the first 8 site columns** of a sheet are reordered from the data.
- **Seat names in an export** (`lite`, `full`, `guest`) are read as before. What `guest` should map to is not verified.
- **Not built, by decision:** offering a department as a sub-site when nearly all its values sit under one site, and counting personal email addresses (both are in `docs/improvements.md`, Open).
- Out of scope for the wizard: credentials, SSO, seat billing, language codes, handover tracking.
