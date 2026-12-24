# Tenant schema

Schema source: the ordered SQL files in this folder. Apply them in filename order. The initialization script in ../postgres.sh must list each migration. New tables require enabled and forced row security with both read and write predicates in the creating migration.
