// Seed runbooks loaded into the agent's SQL table on start.
export type SeedRunbook = {
  id: string;
  title: string;
  tags: string;
  symptoms: string;
  steps: string[];
};

export const SEED_RUNBOOKS: SeedRunbook[] = [
  {
    id: "rb-5xx",
    title: "High 5xx error rate",
    tags: "5xx,502,503,500,errors,gateway,api,outage",
    symptoms:
      "error rate spike, 502 bad gateway, 503 unavailable, 500 errors, checkout failing",
    steps: [
      "Check the deploy log: was anything released in the last 60 minutes?",
      "Look at upstream/backend health and recent error logs for the failing endpoint.",
      "If a recent deploy correlates, roll it back first, investigate after.",
      "Check dependencies (database, cache, third-party APIs) for errors or timeouts.",
      "Scale out the service if CPU or request queues are saturated."
    ]
  },
  {
    id: "rb-db-conn",
    title: "Database connection exhaustion",
    tags: "database,postgres,mysql,connections,pool,deploy",
    symptoms:
      "too many connections, connection pool exhausted, timeouts to database, slow queries after deploy",
    steps: [
      "Check current vs max connections on the database.",
      "Find the top clients by connection count and kill idle-in-transaction sessions.",
      "Check whether a recent deploy changed pool size or leaked connections; roll back if so.",
      "Temporarily raise max connections or enable a pooler (e.g. PgBouncer) if safe.",
      "Add an alert on connection usage above 80%."
    ]
  },
  {
    id: "rb-latency",
    title: "Latency spike",
    tags: "latency,slow,p99,performance,timeout",
    symptoms: "p99 latency high, slow responses, requests timing out",
    steps: [
      "Identify which endpoints and regions are slow using tracing or dashboards.",
      "Check database slow query log and cache hit rate.",
      "Check CPU, memory, and garbage collection on the affected hosts.",
      "Look for a noisy neighbor or traffic surge; apply rate limiting if needed.",
      "Roll back recent changes touching the slow path."
    ]
  },
  {
    id: "rb-disk",
    title: "Disk full",
    tags: "disk,storage,space,logs,volume",
    symptoms:
      "no space left on device, disk usage 100%, writes failing, logs filling disk",
    steps: [
      "Identify the full volume with df and the largest directories with du.",
      "Rotate or truncate runaway logs; delete old temp files and core dumps.",
      "Expand the volume if it is on resizable storage.",
      "Restart services that crashed from failed writes.",
      "Add disk usage alerting and log rotation limits."
    ]
  },
  {
    id: "rb-cert",
    title: "TLS certificate expiry",
    tags: "certificate,tls,ssl,https,expired",
    symptoms:
      "certificate expired, ssl handshake failure, browsers showing security warning",
    steps: [
      "Confirm the expiry with openssl s_client against the affected host.",
      "Renew or reissue the certificate from your CA or ACME provider.",
      "Deploy the new certificate to all terminators (load balancers, CDN, ingress).",
      "Verify from outside the network and clear any cached bad chains.",
      "Add expiry monitoring at 30, 14 and 7 days."
    ]
  },
  {
    id: "rb-bad-deploy",
    title: "Bad deploy / regression",
    tags: "deploy,release,rollback,regression,version",
    symptoms:
      "errors started right after release, new version failing, feature broken after deploy",
    steps: [
      "Confirm timing: does the start of the issue match a deploy?",
      "Roll back to the last known-good version.",
      "Verify error rate and latency recover after rollback.",
      "Freeze further deploys until the cause is understood.",
      "Capture the diff and logs for the postmortem."
    ]
  },
  {
    id: "rb-queue",
    title: "Queue backlog",
    tags: "queue,backlog,workers,consumers,lag,jobs",
    symptoms:
      "queue depth growing, jobs delayed, consumer lag, messages not processed",
    steps: [
      "Check consumer health: are workers running and not crash-looping?",
      "Look for a poison message blocking the queue; move it to a dead-letter queue.",
      "Scale out consumers if throughput is the limit.",
      "Check downstream dependencies the consumers call for slowness.",
      "Once drained, confirm no message loss and processing is back to real time."
    ]
  },
  {
    id: "rb-dns",
    title: "DNS failure",
    tags: "dns,resolution,domain,nameserver",
    symptoms:
      "domain not resolving, NXDOMAIN, intermittent name resolution failures",
    steps: [
      "Query authoritative and public resolvers (dig) to see where resolution fails.",
      "Check recent DNS record changes and the registrar/nameserver status.",
      "Verify TTLs; revert any bad record change.",
      "Check the DNS provider status page.",
      "Consider a temporary hosts or secondary DNS workaround for critical internal services."
    ]
  }
];
