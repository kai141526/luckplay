"""Generate the reviewed, standalone IAM bootstrap stack. No AWS calls."""
import json
from pathlib import Path

ACCOUNT = "736378566829"
REGION = "ap-southeast-7"
USER = "luckplay-ai-ops"
PREFIX = "arn:aws:"
IAM = PREFIX + "iam::" + ACCOUNT + ":"
DEV = "luckplay-dev-th"
PROD = "luckplay-prod-"
SCOPES = ["DevMedia", "DevHost", "DevOps", "ProdPlatform"]
DEV_BUNDLE = ("DevMedia", "DevHost")
resources = {}


def doc(statements):
    return {"Version": "2012-10-17", "Statement": statements}


def statement(service, actions, resource="*", condition=None):
    rule = {"Effect": "Allow", "Action": [service + ":" + a for a in actions.split()],
            "Resource": resource}
    if condition:
        rule["Condition"] = condition
    return rule


def arn(service, suffix):
    return f"arn:aws:{service}:{REGION}:{ACCOUNT}:{suffix}"


def trust(kind, name):
    return doc([{"Effect": "Allow", "Principal": {kind: name}, "Action": "sts:AssumeRole"}])


def role(scope, rules):
    # Disabling a scope also blocks writes from an already issued STS session.
    expiry = {"Fn::If": [scope + "Enabled", {"Ref": "ApprovedUntil"}, "2000-01-01T00:00:00Z"]}
    guards = [
        {"Effect": "Deny", "Action": "*", "Resource": "*",
         "Condition": {"DateGreaterThanEquals": {"aws:CurrentTime": expiry}}},
        {"Effect": "Deny", "NotAction": ["iam:PassRole", "iam:GetInstanceProfile",
                                        "iam:CreateServiceLinkedRole", "sts:GetCallerIdentity"],
         "Resource": "*", "Condition": {"StringNotEquals": {"aws:RequestedRegion": REGION}}},
    ]
    policy = doc(guards + rules)
    assert len(json.dumps(policy, separators=(",", ":"))) < 10240
    assume = trust("AWS", IAM + "user/" + USER)
    assume["Statement"][0]["Condition"] = {"DateLessThan": {"aws:CurrentTime": expiry}}
    resources[scope] = {"Type": "AWS::IAM::Role", "Properties": {
        "RoleName": "Luckplay" + scope, "MaxSessionDuration": 3600,
        "AssumeRolePolicyDocument": assume,
        "Policies": [{"PolicyName": "OwnerWindow", "PolicyDocument": policy}]}}


def bucket(name):
    resource = "arn:aws:s3:::" + name
    return [
        statement("s3", "CreateBucket", resource,
                  {"StringEquals": {"s3:LocationConstraint": REGION}}),
        statement("s3", "ListBucket Get* ListTagsForResource TagResource PutBucketTagging "
                  "PutBucketOwnershipControls PutBucketPublicAccessBlock PutEncryptionConfiguration "
                  "PutBucketVersioning", resource, {"StringEquals": {"s3:ResourceAccount": ACCOUNT}}),
    ]


def network(env):
    # Mutations of existing resources require both ownership tags.
    tags = {"StringEquals": {"aws:ResourceTag/Project": "luckplay", "aws:ResourceTag/Environment": env}}
    return [
        statement("ec2", "Describe*"),
        statement("ec2", "CreateVpc CreateSubnet CreateInternetGateway CreateRouteTable "
                  "CreateSecurityGroup AllocateAddress"),
        statement("ec2", "CreateTags", condition={"Null": {"ec2:CreateAction": "false"}}),
        statement("ec2", "ModifyVpcAttribute ModifySubnetAttribute AttachInternetGateway "
                  "CreateRoute AssociateRouteTable "
                  + ("AuthorizeSecurityGroupIngress " if env == "prod" else "")
                  + "AuthorizeSecurityGroupEgress RevokeSecurityGroupEgress", condition=tags),
    ]


def pass_role(name, service):
    return statement("iam", "PassRole", IAM + "role/" + name,
                     {"StringEquals": {"iam:PassedToService": service}})


# The administrator owns runtime identities. Deployment roles cannot create or change IAM roles.
resources["DevRuntime"] = {"Type": "AWS::IAM::Role", "Properties": {
    "RoleName": DEV, "AssumeRolePolicyDocument": trust("Service", "ec2.amazonaws.com"),
    "ManagedPolicyArns": ["arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"]}}
resources["DevProfile"] = {"Type": "AWS::IAM::InstanceProfile", "Properties": {
    "InstanceProfileName": DEV, "Roles": [{"Ref": "DevRuntime"}]}}
for logical, suffix in [("ProdTask", "task"), ("ProdExecution", "execution")]:
    props = {"RoleName": PROD + suffix, "AssumeRolePolicyDocument": trust("Service", "ecs-tasks.amazonaws.com")}
    props["AssumeRolePolicyDocument"]["Statement"][0]["Condition"] = {
        "StringEquals": {"aws:SourceAccount": ACCOUNT},
        "ArnLike": {"aws:SourceArn": arn("ecs", "*")},
    }
    if suffix == "execution":
        props["Policies"] = [{"PolicyName": "PullLuckplayImages", "PolicyDocument": doc([
            statement("ecr", "GetAuthorizationToken", condition={"StringEquals": {"aws:RequestedRegion": REGION}}),
            statement("ecr", "GetDownloadUrlForLayer BatchGetImage BatchCheckLayerAvailability",
                      arn("ecr", "repository/" + PROD + "*")),
            statement("logs", "CreateLogStream PutLogEvents", arn("logs", "log-group:/luckplay/prod/*:*")),
        ])}]
    resources[logical] = {"Type": "AWS::IAM::Role", "Properties": props}
media_bucket = "luckplay-th-test-media-" + ACCOUNT
release_object = "arn:aws:s3:::" + media_bucket + "/private/deploy/luckplay-dev.tar.gz"
release_guard = {"StringEquals": {"s3:ResourceAccount": ACCOUNT}, "Bool": {"aws:SecureTransport": "true"}}
resources["DevRuntime"]["Properties"]["Policies"] = [{
    "PolicyName": "ReadDevRelease",
    "PolicyDocument": doc([statement("s3", "GetObject", release_object, release_guard)])}]
role("DevMedia", bucket(media_bucket) + [
    statement("s3", "PutObject GetObject",
              f"arn:aws:s3:::{media_bucket}/smoke/luckplay.png",
              {"StringEquals": {"s3:ResourceAccount": ACCOUNT}}),
])
dev_tags = {"StringEquals": {"aws:ResourceTag/Project": "luckplay", "aws:ResourceTag/Environment": "dev"}}
dev_instance = arn("ec2", "instance/i-083da85053d8cf076")
# Keep the command role out of DevBundle. GetCommandInvocation has no resource-level scope.
role("DevOps", [
    statement("s3", "PutObject", release_object, release_guard),
    statement("ssm", "SendCommand", dev_instance, {"StringEquals": {
        "ssm:resourceTag/Project": "luckplay", "ssm:resourceTag/Environment": "dev"}}),
    statement("ssm", "SendCommand", f"arn:aws:ssm:{REGION}::document/AWS-RunShellScript"),
    statement("ssm", "GetCommandInvocation", condition={"StringEquals": {"aws:RequestedRegion": REGION}}),
])
role("DevHost", network("dev") + [
    statement("ec2", "RunInstances", arn("ec2", "instance/*"), {"StringEquals": {
        "ec2:InstanceType": "t3.large", "aws:RequestTag/Project": "luckplay",
        "aws:RequestTag/Environment": "dev", "ec2:MetadataHttpTokens": "required"}}),
    statement("ec2", "RunInstances", [arn("ec2", x + "/*") for x in
              ["network-interface", "volume"]] + [f"arn:aws:ec2:{REGION}::image/*"]),
    statement("ec2", "RunInstances", [arn("ec2", x + "/*") for x in ["subnet", "security-group"]], dev_tags),
    statement("ec2", "CreateVolume", condition={"StringEquals": {"aws:RequestTag/Environment": "dev"}}),
    statement("ec2", "AttachVolume AssociateAddress", condition=dev_tags),
    statement("iam", "GetInstanceProfile", IAM + "instance-profile/" + DEV),
    pass_role(DEV, "ec2.amazonaws.com"),
])

prod = network("prod") + bucket("luckplay-th-prod-media-" + ACCOUNT)
prod += [
    statement("iam", "CreateServiceLinkedRole", IAM + "role/aws-service-role/*",
              {"StringEquals": {"iam:AWSServiceName": [
                  "ecs.amazonaws.com", "ecs.application-autoscaling.amazonaws.com",
                  "elasticloadbalancing.amazonaws.com", "rds.amazonaws.com", "elasticache.amazonaws.com"]}}),
    statement("ec2", "CreateNatGateway CreateVpcEndpoint"),
    statement("ecs", "CreateCluster CreateService RegisterTaskDefinition TagResource UpdateService "
              "UpdateClusterSettings", [arn("ecs", x + "/" + PROD + "*") for x in
              ["cluster", "service", "task-definition"]]),
    statement("ecr", "CreateRepository PutImageScanningConfiguration TagResource",
              arn("ecr", "repository/" + PROD + "*")),
    pass_role(PROD + "task", "ecs-tasks.amazonaws.com"),
    pass_role(PROD + "execution", "ecs-tasks.amazonaws.com"),
    statement("application-autoscaling", "RegisterScalableTarget PutScalingPolicy TagResource",
              condition={"StringEquals": {"application-autoscaling:service-namespace": "ecs"}}),
    statement("rds", "CreateDBInstance CreateDBSubnetGroup CreateDBParameterGroup ModifyDBInstance "
              "ModifyDBParameterGroup AddTagsToResource", [arn("rds", x + ":" + PROD + "*")
              for x in ["db", "subgrp", "pg"]]),
    statement("elasticache", "CreateReplicationGroup CreateCacheSubnetGroup CreateCacheCluster "
              "ModifyReplicationGroup AddTagsToResource", [arn("elasticache", x + ":" + PROD + "*")
              for x in ["replicationgroup", "subnetgroup", "cluster"]]),
    statement("sqs", "CreateQueue TagQueue GetQueueAttributes GetQueueUrl", arn("sqs", PROD + "*")),
    statement("elasticloadbalancing", "CreateLoadBalancer CreateTargetGroup CreateListener CreateRule "
              "AddTags ModifyTargetGroupAttributes ModifyLoadBalancerAttributes",
              [arn("elasticloadbalancing", x + PROD + "*") for x in [
               "loadbalancer/app/", "targetgroup/", "listener/app/", "listener-rule/app/"]]),
    statement("wafv2", "CreateWebACL UpdateWebACL TagResource", arn("wafv2", "regional/webacl/" + PROD + "*")),
    statement("logs", "CreateLogGroup PutRetentionPolicy TagResource TagLogGroup",
              arn("logs", "log-group:/luckplay/prod/*")),
    statement("cloudwatch", "PutMetricAlarm TagResource", arn("cloudwatch", "alarm:" + PROD + "*")),
]
reads = {
    "ecs": "ListClusters ListServices DescribeClusters DescribeServices DescribeTaskDefinition ListTagsForResource",
    "ecr": "DescribeRepositories ListTagsForResource",
    "application-autoscaling": "DescribeScalableTargets DescribeScalingPolicies ListTagsForResource",
    "rds": "DescribeDBInstances DescribeDBSubnetGroups DescribeDBParameterGroups ListTagsForResource",
    "elasticache": "DescribeCacheClusters DescribeReplicationGroups DescribeCacheSubnetGroups ListTagsForResource",
    "elasticloadbalancing": "Describe*",
    "wafv2": "ListWebACLs GetWebACL ListTagsForResource",
    "cloudwatch": "DescribeAlarms ListTagsForResource GetMetricStatistics ListMetrics",
    "logs": "DescribeLogGroups ListTagsForResource",
    "acm": "ListCertificates DescribeCertificate",
    "guardduty": "ListDetectors",
    "cloudtrail": "DescribeTrails",
}
regional_reads = [statement(k, v, condition={"StringEquals": {"aws:RequestedRegion": REGION}})
                  for k, v in reads.items()]
role("ProdPlatform", prod + [statement(k, v) for k, v in reads.items()])
resources["Inventory"] = {"Type": "AWS::IAM::ManagedPolicy", "Properties": {
    "ManagedPolicyName": "LuckplayInventoryTH", "Users": [USER],
    "PolicyDocument": doc(regional_reads + [
        statement("ssm", "GetConnectionStatus", dev_instance, {"StringEquals": {"aws:RequestedRegion": REGION}}),
        statement("ec2", "DescribeVpcs DescribeSubnets "
        "DescribeSecurityGroups DescribeAvailabilityZones DescribeRouteTables DescribeNatGateways "
        "DescribeVpcEndpoints DescribeImages DescribeInternetGateways", condition={
            "StringEquals": {"aws:RequestedRegion": REGION}})])}}
# The user's 2,048-character inline quota is shared with existing policies.
assert not any(r["Type"] == "AWS::IAM::Policy" for r in resources.values())
assert len(json.dumps(resources["Inventory"]["Properties"]["PolicyDocument"],
                      separators=(",", ":"))) <= 6144
conditions = {}
for scope in SCOPES:
    match = {"Fn::Equals": [{"Ref": "ApprovedScope"}, scope]}
    if scope in DEV_BUNDLE:
        match = {"Fn::Or": [match, {"Fn::Equals": [{"Ref": "ApprovedScope"}, "DevBundle"]}]}
    conditions[scope + "Enabled"] = match

template = {
    "AWSTemplateFormatVersion": "2010-09-09",
    "Description": "Luckplay Thailand v6 - one private DEV release object over TLS. Default: locked.",
    "Parameters": {
        "ApprovedScope": {"Type": "String", "Default": "Locked", "AllowedValues": ["Locked", "DevBundle"] + SCOPES},
        "ApprovedUntil": {"Type": "String", "Default": "2000-01-01T00:00:00Z",
                          "Description": "UTC expiry. Use a short window for one reviewed change.",
                          "AllowedPattern": r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z"},
    },
    "Rules": {"Target": {"Assertions": [
        {"Assert": {"Fn::Equals": [{"Ref": "AWS::AccountId"}, ACCOUNT]}, "AssertDescription": "Wrong account"},
        {"Assert": {"Fn::Equals": [{"Ref": "AWS::Region"}, REGION]}, "AssertDescription": "Wrong region"}]}},
    "Conditions": conditions,
    "Resources": resources,
}
target = Path(__file__).with_name("LuckplayAccess.json")
target.write_text(json.dumps(template, indent=2) + "\n", encoding="utf-8")
assert target.stat().st_size < 51200
