-- 1) Register on the website and click the email link.  2) Put your email below and run this.
update public.profiles
set role = 'admin', status = 'verified', rejection_reason = null
where email = 'your-email@example.com';
