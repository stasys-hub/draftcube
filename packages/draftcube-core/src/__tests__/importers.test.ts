import { describe, expect, it } from 'vitest';
import {
  detectInfraFormat,
  importInfrastructure,
  MAX_INFRA_IMPORT_BYTES,
  MAX_INFRA_NODES
} from '../importers/index.js';
import { exportDiagramToSvg } from '../svg.js';
import { validateDiagram } from '../validation.js';

const assertValidRenderableDiagram = (doc: ReturnType<typeof importInfrastructure>['document']) => {
  const issues = validateDiagram(doc);
  expect(issues.filter((issue) => issue.severity === 'error')).toEqual([]);
  const svg = exportDiagramToSvg(doc, { theme: 'dark' });
  expect(svg).toContain('<svg ');
  expect(svg.endsWith('</svg>')).toBe(true);
  return svg;
};

const COMPOSE_MULTI_NETWORK = `
name: shop-stack
networks:
  edge: {}
  backend: {}
volumes:
  pgdata: {}
  uploads: {}
services:
  proxy:
    image: nginx:1.27-alpine
    ports:
      - "443:443"
      - published: 80
        target: 80
        protocol: tcp
    networks:
      - edge
    depends_on:
      - api
  api:
    build: ./services/api
    ports:
      - "8080:8080"
    networks:
      backend:
        aliases:
          - orders-api
    depends_on:
      db:
        condition: service_healthy
    links:
      - cache:redis-cache
    environment:
      DATABASE_URL: "postgres://admin:SUPER_SECRET_DB_PASS@db:5432/orders"
      SEARCH_URL: "http://search:9200"
    volumes:
      - type: volume
        source: uploads
        target: /srv/uploads
      - ./src:/app/src
      - /var/run/docker.sock:/var/run/docker.sock
  cache:
    image: redis:7-alpine
    networks:
      - backend
  search:
    image: docker.elastic.co/elasticsearch/elasticsearch:8.15.0
    networks:
      - backend
  db:
    image: postgres:16
    networks:
      - backend
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./init.sql:/docker-entrypoint-initdb.d/init.sql
`;

const COMPOSE_NO_NETWORKS_WITH_ANCHORS = `
version: "3.8"
x-common-env: &common-env
  LOG_FORMAT: json
  APP_ENV: production
services:
  traefik:
    image: traefik:v3.1
    depends_on: [app]
  app:
    image: ghcr.io/acme/backend:1.0
    environment:
      <<: *common-env
      API_SECRET: "ANCHOR_SECRET_DO_NOT_LEAK"
    depends_on: [postgres, worker]
  worker:
    image: ghcr.io/acme/celery-worker:1.0
    environment:
      - "BROKER_URL=amqp://guest:ARRAY_SECRET_PASS@rabbitmq:5672/"
  rabbitmq:
    image: rabbitmq:3-management
  postgres:
    image: postgres:16
  prometheus:
    image: prom/prometheus:latest
`;

const QUADLET_POD_BUNDLE: Record<string, string> = {
  'shop.pod': `
[Unit]
Description=Shop Pod

[Pod]
PodName=shop
PublishPort=8080:80
`,
  'web.container': `
[Unit]
Description=Frontend Proxy
Requires=api.service
After=api.service

[Container]
Image=docker.io/library/traefik:v3.1
Pod=shop.pod
PublishPort=8080:80
`,
  'api.container': `
[Unit]
Description=Orders API
Wants=cache.container
After=db.container

[Container]
Image=ghcr.io/acme/api:latest
Pod=shop.pod
Environment=DB_URL=postgres://user:QUADLET_TOP_SECRET@db:5432/app
`,
  'cache.container': `
[Container]
Image=docker.io/library/valkey:8
Pod=shop.pod
`,
  'db.container': `
[Container]
Image=docker.io/library/postgres:16
Pod=shop.pod
Volume=pgdata.volume:/var/lib/postgresql/data
Volume=/etc/localtime:/etc/localtime:ro
`,
  'pgdata.volume': `
[Volume]
VolumeName=pgdata
`
};

const QUADLET_NETWORK_BUNDLE: Record<string, string> = {
  'internal.network': `
[Network]
NetworkName=internal
`,
  'gateway.container': `
[Unit]
After=app.container

[Container]
Image=docker.io/library/caddy:2
Network=internal.network
PublishPort=443:443
`,
  'app.container': `
[Container]
Image=ghcr.io/acme/portal:latest
Network=internal.network
`,
  'metrics.container': `
[Container]
Image=prom/node-exporter:latest
Network=host
`
};

const PODMAN_GENERATE_KUBE_MULTI = `
apiVersion: v1
kind: Pod
metadata:
  name: media-pod
  labels:
    app: media
spec:
  containers:
    - name: caddy
      image: docker.io/library/caddy:2
      ports:
        - containerPort: 80
          hostPort: 8080
    - name: jellyfin
      image: docker.io/jellyfin/jellyfin:latest
      ports:
        - containerPort: 8096
      volumeMounts:
        - name: media-data
          mountPath: /data
    - name: redis
      image: docker.io/library/redis:7
  volumes:
    - name: media-data
      persistentVolumeClaim:
        claimName: media-pvc
---
apiVersion: v1
kind: Service
metadata:
  name: media-svc
spec:
  type: NodePort
  selector:
    app: media
  ports:
    - port: 80
      targetPort: 80
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: media-pvc
spec:
  resources:
    requests:
      storage: 100Gi
`;

const K8S_HELM_MULTI_NAMESPACE = `
apiVersion: v1
kind: Namespace
metadata:
  name: prod-web
---
apiVersion: v1
kind: Namespace
metadata:
  name: prod-data
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: edge-ingress
  namespace: prod-web
spec:
  tls:
    - hosts:
        - api.example.com
  rules:
    - host: api.example.com
      http:
        paths:
          - path: /v1
            pathType: Prefix
            backend:
              service:
                name: api-svc
                port:
                  number: 80
---
apiVersion: v1
kind: Service
metadata:
  name: api-svc
  namespace: prod-web
spec:
  type: ClusterIP
  selector:
    app: orders-api
  ports:
    - port: 80
      targetPort: 8080
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: orders-api
  namespace: prod-web
spec:
  replicas: 3
  template:
    metadata:
      labels:
        app: orders-api
    spec:
      containers:
        - name: api
          image: ghcr.io/acme/orders-api:2.0
          ports:
            - containerPort: 8080
          envFrom:
            - secretRef:
                name: api-secrets
            - configMapRef:
                name: api-config
---
apiVersion: v1
kind: Secret
metadata:
  name: api-secrets
  namespace: prod-web
stringData:
  JWT_SIGNING_KEY: "K8S_ULTRA_SECRET_TOKEN_999"
data:
  DB_PASS_B64: "U0VDUkVUX0I2NF9WQUxVRQ=="
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-config
  namespace: prod-web
data:
  LOG_LEVEL: "info"
  CONFIG_PAYLOAD: "CONFIG_DATA_MUST_NOT_LEAK"
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: postgres-primary
  namespace: prod-data
spec:
  replicas: 1
  template:
    metadata:
      labels:
        app: postgres
    spec:
      containers:
        - name: postgres
          image: postgres:16
          ports:
            - containerPort: 5432
  volumeClaimTemplates:
    - metadata:
        name: pg-wal
      spec:
        resources:
          requests:
            storage: 50Gi
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-api-ingress
  namespace: prod-web
spec:
  podSelector:
    matchLabels:
      app: orders-api
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app: worker
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: billing-worker
  namespace: prod-web
spec:
  replicas: 2
  template:
    metadata:
      labels:
        app: worker
    spec:
      containers:
        - name: worker
          image: ghcr.io/acme/billing-worker:1.0
---
apiVersion: monitoring.coreos.com/v1
kind: ServiceMonitor
metadata:
  name: orders-api-sm
  namespace: prod-web
spec:
  endpoints:
    - port: metrics
`;

const K8S_GATEWAY_API_AND_WORKLOADS = `
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: public-route
spec:
  rules:
    - matches:
        - path:
            value: /api
      backendRefs:
        - name: api-lb
          port: 8080
---
apiVersion: v1
kind: Service
metadata:
  name: api-lb
spec:
  type: LoadBalancer
  selector:
    tier: backend
  ports:
    - port: 8080
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-server
spec:
  replicas: 2
  template:
    metadata:
      labels:
        tier: backend
    spec:
      containers:
        - name: api
          image: ghcr.io/acme/api:1.0
---
apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: log-collector
spec:
  template:
    metadata:
      labels:
        app: fluentbit
    spec:
      containers:
        - name: fluent
          image: cr.fluentbit.io/fluent/fluent-bit:3.1
---
apiVersion: batch/v1
kind: CronJob
metadata:
  name: nightly-cleanup
spec:
  schedule: "0 2 * * *"
  jobTemplate:
    spec:
      template:
        metadata:
          labels:
            app: cleanup
        spec:
          containers:
            - name: runner
              image: alpine:3.20
`;

const K8S_LIST_OUTPUT = `
apiVersion: v1
kind: List
items:
  - apiVersion: v1
    kind: Service
    metadata:
      name: web-svc
      namespace: staging
    spec:
      selector:
        app: web
      ports:
        - port: 80
  - apiVersion: apps/v1
    kind: Deployment
    metadata:
      name: web-frontend
      namespace: staging
    spec:
      replicas: 2
      template:
        metadata:
          labels:
            app: web
        spec:
          containers:
            - name: web
              image: ghcr.io/acme/frontend:3.0
`;

describe('Infrastructure Importers (ADR-0011)', () => {
  it('auto-detects Compose, Podman Quadlets, Kubernetes, and podman generate kube formats', () => {
    expect(detectInfraFormat({ content: COMPOSE_MULTI_NETWORK })).toBe('compose');
    expect(detectInfraFormat({ content: COMPOSE_NO_NETWORKS_WITH_ANCHORS })).toBe('compose');
    expect(detectInfraFormat({ files: QUADLET_POD_BUNDLE })).toBe('quadlet');
    expect(detectInfraFormat({ files: QUADLET_NETWORK_BUNDLE })).toBe('quadlet');
    expect(detectInfraFormat({ content: QUADLET_POD_BUNDLE['web.container'] ?? '' })).toBe(
      'quadlet'
    );
    expect(detectInfraFormat({ content: K8S_HELM_MULTI_NAMESPACE })).toBe('kubernetes');
    expect(detectInfraFormat({ content: PODMAN_GENERATE_KUBE_MULTI })).toBe('kubernetes');
    expect(detectInfraFormat({ content: K8S_LIST_OUTPUT })).toBe('kubernetes');
    expect(detectInfraFormat({ content: 'just some plain notes' })).toBeNull();
  });

  it('imports multi-network Compose Spec with long-form ports/volumes, links, custom builds, and redacted env secrets', () => {
    const result = importInfrastructure({ content: COMPOSE_MULTI_NETWORK });
    expect(result.format).toBe('compose');
    expect(result.document.title).toBe('shop-stack (Compose)');
    expect(result.summary.zones).toBe(2); // edge + backend
    expect(result.summary.nodes).toBe(7); // 5 services + 2 named volumes (bind mounts ignored)
    expect(result.summary.connectors).toBeGreaterThanOrEqual(6);

    const byName = new Map(result.document.items.map((item) => [item.name, item]));
    expect(byName.get('proxy')?.icon).toBe('core:gateway');
    expect(byName.get('proxy')?.description).toContain('443:443');
    expect(byName.get('proxy')?.description).toContain('80:80');
    expect(byName.get('api')?.description).toContain('Custom build');
    expect(byName.get('cache')?.icon).toBe('core:cache');
    expect(byName.get('search')?.icon).toBe('core:monitoring');
    expect(byName.get('db')?.icon).toBe('core:database');
    expect(byName.get('pgdata')?.icon).toBe('core:storage');
    expect(byName.get('uploads')?.icon).toBe('core:storage');

    const svg = assertValidRenderableDiagram(result.document);
    expect(JSON.stringify(result.document)).not.toContain('SUPER_SECRET_DB_PASS');
    expect(svg).not.toContain('SUPER_SECRET_DB_PASS');

    // Excluding volumes leaves only the 5 service nodes.
    const withoutVolumes = importInfrastructure(
      { content: COMPOSE_MULTI_NETWORK },
      { includeVolumes: false }
    );
    expect(withoutVolumes.summary.nodes).toBe(5);
    assertValidRenderableDiagram(withoutVolumes.document);
  });

  it('imports legacy version-3 Compose with YAML anchors and groups into semantic tier zones when no networks exist', () => {
    const result = importInfrastructure({ content: COMPOSE_NO_NETWORKS_WITH_ANCHORS });
    expect(result.format).toBe('compose');
    expect(result.summary.nodes).toBe(6);
    // Automatically grouped into semantic tiers: Edge, Services, Data, Observability.
    expect(result.summary.zones).toBe(4);
    expect(result.summary.connectors).toBeGreaterThanOrEqual(4); // traefik->app, app->postgres, app->worker, worker->rabbitmq

    const svg = assertValidRenderableDiagram(result.document);
    const serialized = JSON.stringify(result.document);
    expect(serialized).not.toContain('ANCHOR_SECRET_DO_NOT_LEAK');
    expect(serialized).not.toContain('ARRAY_SECRET_PASS');
    expect(svg).not.toContain('ANCHOR_SECRET_DO_NOT_LEAK');
    expect(svg).not.toContain('ARRAY_SECRET_PASS');
  });

  it('imports multi-file, network-grouped, single-paste, and standalone Podman Quadlets cleanly', () => {
    // 1. Multi-file Pod bundle
    const podResult = importInfrastructure({ files: QUADLET_POD_BUNDLE });
    expect(podResult.format).toBe('quadlet');
    expect(podResult.summary.zones).toBe(1); // shop (Pod)
    expect(podResult.summary.nodes).toBe(5); // web, api, cache, db, pgdata (host bind /etc/localtime ignored)
    expect(podResult.summary.connectors).toBeGreaterThanOrEqual(4);
    const podSvg = assertValidRenderableDiagram(podResult.document);
    expect(JSON.stringify(podResult.document)).not.toContain('QUADLET_TOP_SECRET');
    expect(podSvg).not.toContain('QUADLET_TOP_SECRET');

    // 2. Network-grouped Quadlets (Network=host stays unzoned outside internal network)
    const netResult = importInfrastructure({ files: QUADLET_NETWORK_BUNDLE });
    expect(netResult.format).toBe('quadlet');
    expect(netResult.summary.zones).toBe(1); // internal (Network)
    expect(netResult.summary.nodes).toBe(3);
    expect(netResult.summary.connectors).toBe(1); // gateway -> app
    assertValidRenderableDiagram(netResult.document);

    // 3. Single pasted multi-unit text with filename comment headers
    const pasted = Object.entries(QUADLET_POD_BUNDLE)
      .map(([name, body]) => `# ${name}\n${body}`)
      .join('\n---\n');
    const pasteResult = importInfrastructure({ content: pasted });
    expect(pasteResult.format).toBe('quadlet');
    expect(pasteResult.summary.nodes).toBe(5);
    expect(pasteResult.summary.zones).toBe(1);
    assertValidRenderableDiagram(pasteResult.document);

    // 4. Standalone single .container paste without filename header
    const standalone = importInfrastructure({
      content: `
[Container]
ContainerName=standalone-redis
Image=docker.io/library/redis:7-alpine
PublishPort=6379:6379
`
    });
    expect(standalone.format).toBe('quadlet');
    expect(standalone.summary.nodes).toBe(1);
    expect(standalone.document.items[0]?.name).toBe('standalone-redis');
    expect(standalone.document.items[0]?.icon).toBe('core:cache');
    assertValidRenderableDiagram(standalone.document);
  });

  it('imports podman generate kube multi-container Pods with Service and PVC', () => {
    const result = importInfrastructure({ content: PODMAN_GENERATE_KUBE_MULTI });
    expect(result.format).toBe('kubernetes');
    expect(result.document.title).toBe('Podman Kube Architecture');
    expect(result.summary.nodes).toBe(3); // media-pod, media-svc, media-pvc
    expect(result.summary.connectors).toBe(2); // media-svc -> media-pod, media-pod -> media-pvc
    const podItem = result.document.items.find((item) => item.name === 'media-pod');
    expect(podItem?.description).toContain('3 containers');
    assertValidRenderableDiagram(result.document);
  });

  it('imports multi-namespace Kubernetes / helm template YAML, CRDs, NetworkPolicies, and redacts Secrets/ConfigMaps', () => {
    const k8sDefault = importInfrastructure({ content: K8S_HELM_MULTI_NAMESPACE });
    expect(k8sDefault.format).toBe('kubernetes');
    expect(k8sDefault.summary.zones).toBe(2); // prod-web + prod-data
    expect(k8sDefault.summary.skipped).toBe(3); // Secret + ConfigMap + unsupported ServiceMonitor CRD
    expect(k8sDefault.document.items.some((item) => item.name === 'api-secrets')).toBe(false);
    expect(k8sDefault.document.items.some((item) => item.name === 'api-config')).toBe(false);
    expect(k8sDefault.summary.connectors).toBeGreaterThanOrEqual(4);
    assertValidRenderableDiagram(k8sDefault.document);

    const k8sWithConfig = importInfrastructure(
      { content: K8S_HELM_MULTI_NAMESPACE },
      { includeConfigResources: true }
    );
    expect(k8sWithConfig.document.items.some((item) => item.name === 'api-secrets')).toBe(true);
    expect(k8sWithConfig.document.items.some((item) => item.name === 'api-config')).toBe(true);
    expect(k8sWithConfig.summary.skipped).toBe(1); // only unsupported ServiceMonitor CRD

    const svg = assertValidRenderableDiagram(k8sWithConfig.document);
    const serialized = JSON.stringify(k8sWithConfig.document);
    for (const secret of [
      'K8S_ULTRA_SECRET_TOKEN_999',
      'U0VDUkVUX0I2NF9WQUxVRQ==',
      'CONFIG_DATA_MUST_NOT_LEAK'
    ]) {
      expect(serialized).not.toContain(secret);
      expect(svg).not.toContain(secret);
    }
  });

  it('imports Gateway API HTTPRoute, DaemonSet, CronJob, and kubectl kind:List manifests', () => {
    const gwResult = importInfrastructure({ content: K8S_GATEWAY_API_AND_WORKLOADS });
    expect(gwResult.format).toBe('kubernetes');
    expect(gwResult.summary.nodes).toBe(5);
    expect(gwResult.summary.connectors).toBe(2); // public-route -> api-lb -> api-server
    // Single default namespace grouped by tier: Edge, Services, Observability.
    expect(gwResult.summary.zones).toBe(3);
    const icons = new Map(gwResult.document.items.map((item) => [item.name, item.icon]));
    expect(icons.get('public-route')).toBe('core:gateway');
    expect(icons.get('api-lb')).toBe('core:load-balancer');
    expect(icons.get('log-collector')).toBe('core:monitoring');
    expect(icons.get('nightly-cleanup')).toBe('core:worker');
    assertValidRenderableDiagram(gwResult.document);

    const listResult = importInfrastructure({ content: K8S_LIST_OUTPUT });
    expect(listResult.format).toBe('kubernetes');
    expect(listResult.document.title).toBe('staging (Kubernetes)');
    expect(listResult.summary.nodes).toBe(2);
    expect(listResult.summary.connectors).toBe(1);
    assertValidRenderableDiagram(listResult.document);

    // Multi-file Kubernetes manifest bundle merges cleanly across files.
    const multiFileK8s = importInfrastructure({
      files: {
        'service.yaml': `
apiVersion: v1
kind: Service
metadata:
  name: auth-svc
spec:
  selector:
    app: auth
  ports:
    - port: 443
`,
        'deployment.yaml': `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: auth-deploy
spec:
  template:
    metadata:
      labels:
        app: auth
    spec:
      containers:
        - name: keycloak
          image: quay.io/keycloak/keycloak:26
`
      }
    });
    expect(multiFileK8s.format).toBe('kubernetes');
    expect(multiFileK8s.summary.nodes).toBe(2);
    expect(multiFileK8s.summary.connectors).toBe(1);
    assertValidRenderableDiagram(multiFileK8s.document);
  });

  it('caps oversized clusters cleanly at MAX_INFRA_NODES with a warning and valid layout', () => {
    const services = Array.from(
      { length: MAX_INFRA_NODES + 15 },
      (_, idx) => `  svc-${idx}:\n    image: alpine:3.20`
    ).join('\n');
    const result = importInfrastructure({ content: `services:\n${services}` });
    expect(result.summary.nodes).toBe(MAX_INFRA_NODES);
    expect(result.summary.skipped).toBe(15);
    expect(result.warnings.some((w) => w.includes(`truncated to ${MAX_INFRA_NODES}`))).toBe(true);
    assertValidRenderableDiagram(result.document);
  });

  it('guards against unrendered Helm templates, YAML alias bombs, oversized inputs, and invalid manifests', () => {
    const unrenderedHelm = `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ .Release.Name }}-api
spec:
  replicas: {{ .Values.replicaCount }}
`;
    expect(() => importInfrastructure({ content: unrenderedHelm })).toThrow(/helm template/i);

    const aliasBomb = `
apiVersion: v1
kind: ConfigMap
metadata:
  name: bomb
  annotations:
    a: &a ["x","x","x","x","x","x","x","x","x","x"]
    b: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a,*a]
    c: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b,*b]
    d: &d [*c,*c,*c,*c,*c,*c,*c,*c,*c,*c]
    e: [*d,*d,*d,*d,*d,*d,*d,*d,*d,*d]
`;
    expect(() => importInfrastructure({ content: aliasBomb })).toThrow(/alias/i);

    const oversized = `services:\n  a:\n    image: nginx\n#${'x'.repeat(MAX_INFRA_IMPORT_BYTES + 10)}`;
    expect(() => importInfrastructure({ content: oversized })).toThrow(/safety limit/i);

    expect(() => importInfrastructure({ content: '' })).toThrow(/detect infrastructure format/i);
    expect(() => importInfrastructure({ content: 'services: {}' }, { format: 'compose' })).toThrow(
      /empty/i
    );
    expect(() =>
      importInfrastructure({ content: '[Unit]\nDescription=Not a quadlet' }, { format: 'quadlet' })
    ).toThrow(/No Podman Quadlet units/i);
  });
});
