# AWS deployment guide

This package targets a single Ubuntu 24.04 x86_64 EC2 instance. The stack has not been deployed. Use a dedicated hostname and a fresh host. An AWS account, chosen region, budget approval, a public subnet with internet routing, its VPC, a key pair, an Ubuntu AMI for the region, a public Route 53 hosted zone and a trusted SSH source IPv4 /32 are required. Compute, public IPv4, storage, DNS and data transfer may incur charges.

## Provisioning

From the project root, with an authorized AWS CLI profile and region, validate the template and inspect the proposed stack in CloudFormation. Select a matching official Ubuntu image with root device /dev/sda1.

```sh
aws cloudformation validate-template --template-body file://deploy/ec2.json
aws cloudformation deploy --template-file deploy/ec2.json --stack-name staybill --no-execute-changeset \
  --parameter-overrides Vpc="$VPC" Subnet="$SUBNET" KeyPair="$KEY_NAME" UbuntuImage="$AMI" \
  AdminCidr="$SSH_CIDR" HostName="$DOMAIN" HostedZone="$ZONE"
```

Review the change set and projected cost, then execute it in the intended AWS account. The [EC2 instance](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-ec2-instance.html) uses an encrypted root volume and a dedicated security group. The [Route 53 record](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-route53-recordset.html) points at the Elastic IP. Wait for DNS resolution, then verify the host key independently before connecting.

## Install

Run from the project root in a POSIX shell with KEY_FILE and DOMAIN set. Transfer only source and configuration, excluding local data and keys.

```sh
tar czf staybill-release.tgz compose.yaml deploy backend/pom.xml backend/Dockerfile backend/src \
  frontend/Dockerfile frontend/package.json frontend/package-lock.json frontend/nginx.conf \
  frontend/index.html frontend/tsconfig.json frontend/vite.config.ts frontend/src
scp -i "$KEY_FILE" staybill-release.tgz "ubuntu@$DOMAIN:~/"
ssh -i "$KEY_FILE" "ubuntu@$DOMAIN" "sudo mkdir -p /opt/staybill && sudo tar xzf staybill-release.tgz -C /opt/staybill && sudo bash /opt/staybill/deploy/install.sh '$DOMAIN'"
curl -fsS "https://$DOMAIN/api/health"
curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN/api/finance"
```

Use only the validated hostname parameter in DOMAIN. Expect UP, then HTTP 401. The installer uses the [Docker Ubuntu repository](https://docs.docker.com/engine/install/ubuntu/) and creates server-only keys under /opt/staybill/.env. [Caddy provisions HTTPS](https://caddyserver.com/docs/automatic-https/). The Compose override removes database, backend and direct frontend host ports. Only Caddy publishes ports 80 and 443. Restrict SSH to the specified address.

Retrieve ADMIN_KEY privately over SSH. Verify admin and resident sign-in using test records, then revoke the test resident key. Record the domain, health responses and verification date without credentials.

## Operations

This is a single-host MVP. Use test data until backup restoration, access controls and monitoring have been reviewed. The application currently uses the schema owner and a shared administrator credential. Named admin identities, restrictive database roles, secret rotation and off-host encrypted backups are outstanding production hardening.

Before any update, create a database backup on the host with restrictive permissions and copy it to private storage. Test restoration on a separate instance. Keep the previous release and corresponding backup together.

```sh
cd /opt/staybill
umask 077
sudo docker compose -f compose.yaml -f deploy/production.yaml exec -T db pg_dump -U staybill -Fc staybill > "$HOME/staybill-$(date +%F-%H%M).dump"
```

Always use both Compose files on the server. The root disk is retained on termination. Deleting the stack can leave billable storage behind. It does not migrate the database to a replacement server.
