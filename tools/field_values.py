"""Semantic value candidates for normalized (CIM) field names.

Each field name maps to an ordered list of candidate values. The synthesizer
tries them in order and keeps the first that fully matches the capture group's
own sub-pattern, so a narrow group like ({user}Root) still gets a legal value
while a broad group like ({user}[^"]{1,2000}) gets a realistic one.

Coverage is deliberately weighted toward the highest-frequency names in the
corpus (host/time/user/src_ip/domain/... account for the bulk of occurrences).
"""

import datetime

BASE_TIME = datetime.datetime(2026, 10, 27, 14, 32, 10)


def timestamps(variant=0):
    """Renderings of one instant in every format seen in the corpus.

    The *format* ordering is fixed, because the field regex pins the format and
    the first candidate that fully matches wins. The *instant* shifts with
    `variant`, which is what makes successive samples differ.
    """
    t = BASE_TIME - datetime.timedelta(seconds=variant * 137 + variant * variant * 11)
    epoch = int((t - datetime.datetime(1970, 1, 1)).total_seconds())
    return [
        t.strftime("%Y-%m-%dT%H:%M:%SZ"),
        t.strftime("%Y-%m-%dT%H:%M:%S.123Z"),
        t.strftime("%Y-%m-%dT%H:%M:%S.123456Z"),
        t.strftime("%Y-%m-%dT%H:%M:%S+00:00"),
        t.strftime("%Y-%m-%dT%H:%M:%S"),
        t.strftime("%Y-%m-%d %H:%M:%S.123"),
        t.strftime("%Y-%m-%d %H:%M:%S"),
        t.strftime("%Y/%m/%d %H:%M:%S"),
        t.strftime("%m/%d/%Y %H:%M:%S"),
        t.strftime("%m/%d/%Y %I:%M:%S %p"),
        t.strftime("%d/%b/%Y:%H:%M:%S +0000"),
        t.strftime("%b %d %H:%M:%S %Y"),
        t.strftime("%b %d %H:%M:%S"),
        t.strftime("%d %b %Y %H:%M:%S"),
        t.strftime("%Y%m%d%H%M%S"),
        f"{epoch}123",
        str(epoch),
        t.strftime("%H:%M:%S"),
    ]


TIMESTAMPS = timestamps(0)

_TIME_NAMES = (
    "time",
    "date",
    "timestamp",
)

_HOSTS = [
    "wkstn-4417.corp.example.com",
    "wkstn-2290.corp.example.com",
    "srv-app-02.corp.example.com",
    "wkstn-4417",
    "collector-01",
    "SRV-APP-02",
]
_USERS = [
    "jdeslauriers",
    "mchen",
    "svc_backup",
    "a.okafor",
    "Administrator",
    "Root",
    "SYSTEM",
    "t.novak",
]
_EMAILS = [
    "jdeslauriers@corp.example.com",
    "mchen@corp.example.com",
    "ap@corp.example.com",
    "a.okafor@corp.example.com",
]
_IPS_SRC = ["10.4.17.22", "192.168.14.50", "203.0.113.47", "10.4.19.88", "172.16.8.31"]
_IPS_DST = ["10.9.33.8", "198.51.100.22", "172.16.4.19", "10.9.41.200", "203.0.113.9"]

VALUES = {
    # time
    "time": TIMESTAMPS,
    "start_time": TIMESTAMPS,
    "end_time": TIMESTAMPS,
    "event_time": TIMESTAMPS,
    "received_time": TIMESTAMPS,
    "logon_time": TIMESTAMPS,
    "creation_time": TIMESTAMPS,
    "timestamp": TIMESTAMPS,
    "time_taken": ["124", "1500", "3"],
    "duration": ["124", "1500", "3"],
    # identity
    "user": _USERS,
    "username": _USERS,
    "src_user": _USERS,
    "dest_user": _USERS,
    "account": _USERS,
    "identity": _USERS,
    "user_email": _EMAILS,
    "src_user_email": _EMAILS,
    "dest_user_email": _EMAILS,
    "email": _EMAILS,
    "email_address": _EMAILS,
    "recipient": _EMAILS,
    "recipients": ["jdeslauriers@corp.example.com,ap@corp.example.com"] + _EMAILS,
    "sender": ["billing@acme-vendor.example.com"] + _EMAILS,
    "user_fullname": ["Jordan Deslauriers", "Jordan D"],
    "user_lastname": ["Deslauriers"],
    "user_firstname": ["Jordan"],
    "user_sid": ["S-1-5-21-3623811015-3361044348-30300820-1013"],
    "user_type": ["IAMUser", "User", "user", "Employee", "employee"],
    "user_agent": [
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
        "aws-cli/2.17.4 Python/3.11.9",
        "curl/8.7.1",
    ],
    "user_arn": ["arn:aws:iam::123456789012:user/jdeslauriers"],
    "assumed_role_arn": ["arn:aws:sts::123456789012:assumed-role/AdminRole/jdeslauriers"],
    "role_arn": ["arn:aws:iam::123456789012:role/AdminRole"],
    "role": ["AdminRole", "ReadOnly"],
    "principal_id": ["AIDAJ4V2EXAMPLEPRINCIPAL"],
    "aws_account": ["123456789012"],
    "logon_id": ["0x3e7", "0x1a2b3c"],
    "logon_type": ["3", "10", "2"],
    "group_name": ["Domain Admins", "finance-ro"],
    "group": ["Domain Admins", "finance-ro"],
    "domain": ["corp.example.com", "CORP", "example.com"],
    "email_domain": ["corp.example.com", "example.com"],
    "src_domain": ["corp.example.com", "CORP"],
    "dest_domain": ["corp.example.com", "CORP"],
    # hosts / network
    "host": _HOSTS,
    "src_host": ["wkstn-4417.corp.example.com", "wkstn-4417"],
    "dest_host": ["srv-app-02.corp.example.com", "srv-app-02"],
    "hostname": _HOSTS,
    "src_ip": _IPS_SRC,
    "dest_ip": _IPS_DST,
    "ip": _IPS_SRC,
    "client_ip": _IPS_SRC,
    "server_ip": _IPS_DST,
    "nat_ip": ["198.51.100.7"],
    "src_port": ["52814", "49201", "443"],
    "dest_port": ["443", "445", "3389", "8443"],
    "port": ["443", "8443"],
    "protocol": ["tcp", "TCP", "udp", "HTTPS", "6"],
    "src_mac": ["00:1b:44:11:3a:b7"],
    "dest_mac": ["00:1b:44:11:3a:c9"],
    "mac": ["00:1b:44:11:3a:b7"],
    "bytes": ["4096", "1048576", "512"],
    "bytes_in": ["4096", "512"],
    "bytes_out": ["8192", "1024"],
    "packets": ["12", "480"],
    "url": ["https://portal.example.com/threats/8f2c1d4a", "http://example.com/a"],
    "full_url": ["https://portal.example.com/threats/8f2c1d4a"],
    "uri": ["/api/v1/threats/8f2c1d4a", "/index.html"],
    "uri_path": ["/api/v1/threats", "/index.html"],
    "uri_query": ["id=8f2c1d4a&page=1"],
    "web_domain": ["portal.example.com"],
    "referrer": ["https://portal.example.com/login"],
    "http_method": ["GET", "POST"],
    "http_response_code": ["200", "403", "404", "500"],
    "method": ["GET", "POST"],
    "region": ["us-east-1", "us-west-2"],
    "zone": ["us-east-1a"],
    "vpc": ["vpce-0a1b2c3d4e5f67890"],
    "interface": ["eth0", "GigabitEthernet0/1"],
    "vlan": ["42"],
    # files / processes
    "file_name": ["q3-forecast.xlsx", "payload.dll", "report.pdf"],
    "file_path": ["C:\\Users\\jdeslauriers\\Documents\\q3-forecast.xlsx", "/var/log/syslog"],
    "file_ext": ["xlsx", "dll", "pdf", "exe"],
    "file_parent": ["Documents", "C:\\Users\\jdeslauriers\\Documents"],
    "file_size": ["204800", "1048576"],
    "directory": ["C:\\Users\\jdeslauriers\\Documents", "/var/log"],
    "share_name": ["\\\\srv-app-02\\finance", "finance"],
    "process_name": ["powershell.exe", "sshd", "chrome.exe"],
    "process": ["powershell.exe", "sshd"],
    "process_id": ["4812", "1337"],
    "pid": ["4812", "1337"],
    "parent_process_name": ["explorer.exe", "systemd"],
    "parent_process": ["explorer.exe", "systemd"],
    "command_line": ["powershell.exe -NoProfile -EncodedCommand SQBFAFgA"],
    "process_command_line": ["powershell.exe -NoProfile -EncodedCommand SQBFAFgA"],
    "service_name": ["Spooler", "sshd"],
    "service": ["signin.amazonaws.com", "sshd"],
    "md5": ["9e107d9d372bb6826bd81d3542a419d6"],
    "sha1": ["2fd4e1c67a2d28fced849ee1bb76e7391b93eb12"],
    "sha256": ["e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    "hash": ["9e107d9d372bb6826bd81d3542a419d6"],
    "registry_key": ["HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run"],
    "registry_value": ["Updater"],
    # activity / outcome
    "activity": ["file-write", "logon", "email-send"],
    "action": ["allow", "block", "Permitted", "blocked", "create", "delete"],
    "operation": ["CreateLoginProfile", "AssumeRole", "GetObject"],
    "event_name": ["Spam", "Phishing", "User Login", "file-write"],
    "event_code": ["4624", "8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412", "1102"],
    "event_type": ["AwsApiCall", "security-alert", "authentication"],
    "log_type": ["AwsApiCall", "syslog"],
    "outcome": ["true", "success", "Success", "SUCCESS", "false", "failure", "allowed"],
    "result": ["success", "Success", "failure"],
    "result_code": ["0", "AccessDenied", "200"],
    "failure_reason": ["AccessDenied", "Invalid credentials", "0xC000006D"],
    "status": ["success", "200", "active"],
    "severity": ["high", "High", "5", "medium"],
    "alert_severity": ["high", "High", "5", "critical"],
    "alert_name": ["Suspicious Sign-in", "Spam", "Data Exfiltration Attempt"],
    "alert_type": ["Spam", "Phishing", "Malware", "dlp"],
    "alert_id": ["8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412", "ALERT-4471"],
    "threat_id": ["8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412"],
    "threat_name": ["Emotet", "Spam"],
    "rule_name": ["Block Financial Data Egress", "DLP-Finance-01"],
    "policy_name": ["Finance DLP Policy"],
    "category": ["dlp", "Malware", "Suspicious Activity"],
    "sub_category": ["email", "endpoint"],
    "object": ["q3-forecast.xlsx", "finance-reports", "CN=Jordan,OU=Users,DC=corp,DC=example,DC=com"],
    "object_type": ["file", "user", "bucket"],
    "app": ["Microsoft Exchange", "Salesforce", "AWS CloudTrail"],
    "application": ["Microsoft Exchange", "Salesforce"],
    "subject": ["Invoice #4471 is overdue"],
    "message_id": ["CAHk9x2mQ7vR@mail.acme-vendor.example.com"],
    "additional_info": [
        "https://portal.abnormalsecurity.com/threats/8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412"
    ],
    "message": ["Operation completed successfully"],
    "description": ["User signed in from a new location"],
    "reason": ["Policy violation"],
    "mfa": ["true", "false"],
    "readonly": ["true", "false"],
    "vendor": ["Abnormal Security", "Amazon"],
    "product": ["Abnormal Security", "AWS CloudTrail"],
    "device_type": ["workstation", "firewall"],
    "os": ["Windows 10", "Ubuntu 22.04"],
    "country": ["US", "United States"],
    "city": ["Boston"],
    "state": ["MA"],
    "dlp_rule": ["Block Financial Data Egress"],
    "attachment_name": ["q3-forecast.xlsx"],
    "query": ["SELECT * FROM customers"],
    "query_type": ["A", "AAAA"],
    "dns_query": ["portal.example.com"],
    "session_id": ["sess-8f2c1d4a6b19"],
    "request_id": ["8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412"],
    "tenant": ["corp"],
    "org": ["corp"],
    "instance_id": ["i-0a1b2c3d4e5f67890"],
    "resource": ["arn:aws:s3:::finance-reports"],
    "bucket": ["finance-reports"],
    "key": ["q3/forecast.xlsx"],
    "version": ["1.08", "2.0"],
    "count": ["1", "7"],
    "percent": ["93"],
    "id": ["4551438129", "8f2c1d4a"],
}

# Generic fallbacks, tried for any unknown field name before falling back to
# structural generation from the regex itself.
GENERIC = [
    "value",
    "unknown",
    "0",
    "1",
    "true",
    "none",
    "-",
]


def _rotate(values, by):
    if not values or not by:
        return list(values)
    k = by % len(values)
    return list(values[k:]) + list(values[:k])


def candidates(field_name, variant=0):
    """Ordered candidate values to try for a capture group named `field_name`.

    `variant` rotates the list so successive samples pick different values.
    Time-like fields instead get the same format ordering at a shifted instant,
    since the format is pinned by the regex but the instant is free.
    """
    n = field_name.lower()
    # Exact entries first: `time_taken` and `duration` contain "time" but hold
    # elapsed milliseconds, not an instant.
    if field_name in VALUES:
        vals = VALUES[field_name]
        if vals is TIMESTAMPS:
            return timestamps(variant) + GENERIC
        return _rotate(vals, variant) + GENERIC
    if any(t in n for t in _TIME_NAMES):
        return timestamps(variant) + GENERIC
    # Suffix/substring heuristics for the long tail of 1,290 distinct names.
    for key, vals in (
        ("email", _EMAILS),
        ("_ip", _IPS_SRC),
        ("ip_", _IPS_SRC),
        ("host", _HOSTS),
        ("user", _USERS),
        ("port", ["443", "52814"]),
        ("file", ["q3-forecast.xlsx"]),
        ("path", ["/var/log/syslog"]),
        ("name", ["example-name"]),
        ("url", ["https://portal.example.com/a"]),
        ("domain", ["corp.example.com"]),
        ("bytes", ["4096"]),
        ("size", ["4096"]),
        ("count", ["7"]),
        ("code", ["0", "200"]),
        ("id", ["8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412", "4551438129"]),
        ("hash", ["9e107d9d372bb6826bd81d3542a419d6"]),
        ("mac", ["00:1b:44:11:3a:b7"]),
        ("guid", ["8f2c1d4a-6b19-4e7f-9a30-cc81e5b7d412"]),
    ):
        if key in n:
            return _rotate(vals, variant) + GENERIC
    return list(GENERIC)
