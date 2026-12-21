// Zone 1 Nginx njs helper: computes dual-window HMAC-SHA256 IP hashes
// so Zone 2 (luckplay-core-server) never receives or stores plaintext client IPs.
import crypto from 'crypto';

function currentEpochBucket(nowMs, offsetBuckets) {
    // 12-hour rotating bucket in UTC
    const bucketSeconds = 12 * 3600;
    const bucket = Math.floor(nowMs / 1000 / bucketSeconds) + offsetBuckets;
    return String(bucket);
}

function computeHash(ip, secret, bucket) {
    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(bucket + ':' + ip);
    return hmac.digest('hex');
}

function ipHashCurr(r) {
    const secret = process.env.RISK_IP_SECRET_CURR || 'local-dev-risk-ip-secret-curr-change-me';
    const bucket = currentEpochBucket(Date.now(), 0);
    return computeHash(r.remoteAddress || '0.0.0.0', secret, bucket);
}

function ipHashPrev(r) {
    const secret = process.env.RISK_IP_SECRET_PREV || 'local-dev-risk-ip-secret-prev-change-me';
    const bucket = currentEpochBucket(Date.now(), -1);
    return computeHash(r.remoteAddress || '0.0.0.0', secret, bucket);
}

export default { ipHashCurr, ipHashPrev };
