locals {
  name = "luckplay-dev-th"
}

variable "ami_id" {
  description = "Pinned Canonical Ubuntu 24.04 LTS amd64 AMI in Thailand."
  type        = string
  validation {
    condition     = can(regex("^ami-[0-9a-f]{17}$", var.ami_id))
    error_message = "Specify a pinned AMI ID."
  }
}

data "aws_ami" "ubuntu" {
  owners = ["099720109477"]
  filter {
    name   = "image-id"
    values = [var.ami_id]
  }
  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*"]
  }
}

data "aws_availability_zones" "available" {
  state = "available"
}

resource "aws_vpc" "dev" {
  cidr_block           = "10.20.0.0/16"
  enable_dns_hostnames = true
  tags                 = { Name = local.name }
}

resource "aws_internet_gateway" "dev" {
  vpc_id = aws_vpc.dev.id
}

resource "aws_subnet" "host" {
  vpc_id                  = aws_vpc.dev.id
  cidr_block              = "10.20.1.0/24"
  availability_zone       = sort(data.aws_availability_zones.available.names)[0]
  map_public_ip_on_launch = false
}

resource "aws_route_table" "host" {
  vpc_id = aws_vpc.dev.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.dev.id
  }
}

resource "aws_route_table_association" "host" {
  subnet_id      = aws_subnet.host.id
  route_table_id = aws_route_table.host.id
}

resource "aws_security_group" "host" {
  name   = local.name
  vpc_id = aws_vpc.dev.id
  # Deny ingress until Nginx, origin authentication and Access are verified.
  ingress = []
  egress {
    protocol    = "tcp"
    from_port   = 443
    to_port     = 443
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# Pre-created by the IAM administrator. Terraform cannot edit its own roles.
resource "aws_instance" "host" {
  ami                    = data.aws_ami.ubuntu.id
  instance_type          = "t3.large"
  subnet_id              = aws_subnet.host.id
  vpc_security_group_ids = [aws_security_group.host.id]
  iam_instance_profile   = local.name
  tags                   = { Name = local.name }
  depends_on             = [aws_route_table_association.host]

  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }
  root_block_device {
    volume_type = "gp3"
    volume_size = 20
    encrypted   = true
  }
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_ebs_volume" "data" {
  availability_zone = aws_instance.host.availability_zone
  type              = "gp3"
  size              = 100
  encrypted         = true
  tags              = { Name = "${local.name}-data" }
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_volume_attachment" "data" {
  device_name = "/dev/sdf"
  volume_id   = aws_ebs_volume.data.id
  instance_id = aws_instance.host.id
}

resource "aws_eip" "host" {
  domain     = "vpc"
  instance   = aws_instance.host.id
  depends_on = [aws_internet_gateway.dev]
  lifecycle {
    prevent_destroy = true
  }
}

output "dev_host" {
  value = {
    instance_id = aws_instance.host.id
    public_ipv4 = aws_eip.host.public_ip
    volume_id   = aws_ebs_volume.data.id
    vpc_id      = aws_vpc.dev.id
  }
}
