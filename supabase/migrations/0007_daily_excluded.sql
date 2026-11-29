-- A category can stay out of the day-level views (the spending calendar and a
-- tapped day) while still counting in every monthly total — a monthly skincare
-- haul shouldn't paint one day dark and hide the everyday pattern.
--
-- NULL means counted, so existing categories keep working with no backfill.

alter table categories add column daily_excluded boolean;

comment on column categories.daily_excluded is
  'true = ไม่นับในมุมมองรายวัน (ปฏิทิน), แต่ยังรวมในยอดทั้งเดือน; NULL/false = นับ';
