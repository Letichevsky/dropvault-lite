-- Runs once, when the Postgres volume is created. Tests use their own database
-- so they never touch demo data.
CREATE DATABASE dropvault_test;
