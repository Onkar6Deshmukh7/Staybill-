# StayBill on EC2 for the first time

Use this for a private practice session with fictional data. Your Windows laptop connects to a rented Linux computer via encrypted SSH. Docker runs StayBill on that computer. You won't need a domain, an AWS API access key or a public application port.

## 1. Protect your account and budget

1. Start at [AWS Free Tier](https://aws.amazon.com/free/). If you already have an AWS account, sign in and check its plan. Eligible new customers can choose the Free plan. Complete the identity, phone and payment verification AWS requests. Pause if only a Paid plan is offered.
2. Enable [multi-factor authentication for the root user](https://docs.aws.amazon.com/IAM/latest/UserGuide/enable-virt-mfa-for-root.html). Store recovery details privately. Use a separate console identity with appropriate EC2 permissions for normal work. Avoid creating root access keys.
3. On Console Home check **Cost and Usage** for the plan, remaining credits and expiration date. In **Billing and Cost Management → Budgets → Create budget**, choose the simplified **Zero spend budget** template if available, add your email and create it. Alerts can be delayed and do not stop resources.
4. Check [Free plan terms](https://aws.amazon.com/free/free-tier-faqs/) before accepting upgrades. New eligible accounts receive USD 100 initially and can earn another USD 100. The Free plan ends after six months or when credits run out, whichever is earlier. Save anything important locally well before expiry.

## 2. Launch one server

In the AWS console choose Asia Pacific (Mumbai), ap-south-1, or another nearby region. Stay in that region. Search for EC2 and select **Instances → Launch instances**. Check [EC2 Free Tier eligibility](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-free-tier-usage.html) and the labels in your account.

| Field | Choice |
|---|---|
| Name and count | staybill-lab, one instance |
| Machine image | Official Canonical Ubuntu Server 24.04 LTS, 64-bit x86, marked eligible |
| Instance type | t3.small if marked eligible. Its 2 GiB of RAM is tight during builds. |
| Key pair | Create staybill-lab, RSA, .pem. Keep the downloaded file private. |
| Network | Default VPC, public subnet, auto-assign public IPv4 enabled |
| Firewall | New security group, SSH TCP 22 from My IP only. Leave HTTP and HTTPS unchecked. |
| Disk | One encrypted gp3 volume, 20 GiB for this lab. Check Delete on termination if the lab is disposable. |
| Advanced | Use standard CPU credits if available. Leave detailed monitoring off. |

Review the summary, [regional compute and disk estimates](https://calculator.aws/) and [public IPv4 pricing](https://aws.amazon.com/vpc/pricing/). Eligible resources still consume credits. Skip Elastic IP, NAT gateway, load balancer, RDS and Route 53 for this session. If you see an unexpected charge or plan upgrade prompt, stop before launching.

When ready, launch and wait for the instance to be running with status checks passed. Select it and copy the public IPv4 address.

## 3. Connect from Windows

Open PowerShell. Replace the sample address below with the instance's public IPv4. The commands assume the key downloaded to Downloads. Put it in your private SSH folder and restrict access to your Windows account. Run the copy step only once.

```powershell
Set-Location D:\Job\practice\staybill
$Server = '203.0.113.10'
New-Item -ItemType Directory -Force "$HOME\.ssh" | Out-Null
$Key = "$HOME\.ssh\staybill-lab.pem"
if (!(Test-Path -LiteralPath $Key)) { Copy-Item "$HOME\Downloads\staybill-lab.pem" $Key }
icacls.exe $Key /inheritance:r /grant:r "$([System.Security.Principal.WindowsIdentity]::GetCurrent().Name):(R)"
ssh -i $Key "ubuntu@$Server"
```

Before accepting a new host, compare the matching key fingerprint with the instance system log using [AWS connection prerequisites](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/connection-prereqs-general.html). If SSH times out, check the current address and My IP rule. Never open SSH to everyone. Once connected, type `exit` to return to PowerShell.

## 4. Transfer only the application

The prepared archive is in deploy. To rebuild it after code changes, run the tar command below. It explicitly excludes the need to copy .env, database records, node_modules, Git files and private keys.

```powershell
tar.exe -czf deploy/staybill-lab.tgz compose.yaml backend/pom.xml backend/Dockerfile backend/src frontend/Dockerfile frontend/package.json frontend/package-lock.json frontend/nginx.conf frontend/index.html frontend/tsconfig.json frontend/vite.config.ts frontend/src
scp -i $Key deploy/staybill-lab.tgz "ubuntu@${Server}:~/"
ssh -i $Key "ubuntu@$Server"
```

## 5. Set up Docker on Ubuntu

Run these commands **inside the SSH session** on a fresh Ubuntu 24.04 x86_64 host. They use [Docker's Ubuntu repository](https://docs.docker.com/engine/install/ubuntu/).

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl openssl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo docker compose version
```

Extract the app and generate separate server credentials. Build one service at a time to reduce memory use.

```bash
mkdir -p ~/staybill
cd ~/staybill
tar -xzf ~/staybill-lab.tgz
umask 077
if [ ! -e .env ]; then
  printf 'ADMIN_KEY=%s\nPOSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env
fi
sudo docker compose build backend && sudo docker compose build frontend && sudo docker compose up -d --wait
sudo docker compose ps
curl -fsS http://127.0.0.1:5180/api/health
```

Expect three healthy services and an UP response. If a build exits with code 137, check memory with `free -h` and the system log before retrying. If startup fails, inspect `sudo docker compose logs --tail 50 backend`. Keep secrets out of screenshots and messages.

Privately display the server's StayBill login key with `grep '^ADMIN_KEY=' .env`. Copy only the value after the equals sign. Run `exit` to return to PowerShell.

## 6. Review the remote app privately

```powershell
ssh -i $Key -o ExitOnForwardFailure=yes -N -L 127.0.0.1:5181:127.0.0.1:5180 "ubuntu@$Server"
```

Keep the terminal open. A quiet terminal is normal. Visit [the remote StayBill lab](http://127.0.0.1:5181) and use the remote ADMIN_KEY. Your local copy uses port 5180. No AWS credentials go in StayBill. Press Ctrl+C to close the tunnel.

## 7. End the session

Closing the terminal or running Docker Compose down leaves the EC2 server running. Use **EC2 → Instances → select staybill-lab → Instance state → Stop instance** to pause it. Verify the state reads Stopped. EBS storage can continue consuming credits. After restarting, update $Server with the new public IP, reconnect, run `cd ~/staybill && sudo docker compose up -d --wait` and reopen the tunnel.

To permanently remove the lab, export anything you need first. Terminating an instance can erase the database on its root disk. Only when finished, choose **Terminate instance** and check **Volumes**, **Snapshots**, **Elastic IPs** and Billing for leftover resources. See [AWS stop and start behavior](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/Stop_Start.html).
