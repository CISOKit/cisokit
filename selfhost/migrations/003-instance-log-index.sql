CREATE INDEX IF NOT EXISTS instance_logs_recent ON records (tenant, kind, updated DESC, id DESC) WHERE kind = 'instance-logs';
