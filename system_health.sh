#!/usr/bin/env bash
set -euo pipefail

# Production server health check script
# Exit codes: 0 = healthy, 1 = warning, 2 = critical

CPU_THRESHOLD=90
MEM_THRESHOLD=85
DISK_THRESHOLD=80
CRITICAL_OFFSET=10
JSON_OUTPUT=false
LOG_FILE="health_log.txt"
MAX_LOG_KB=1024
MAX_ROTATIONS=5

usage() {
  cat <<'EOF'
Usage: system_health.sh [OPTIONS]

Collects CPU, memory, disk (all mounted filesystems), load average, and top 5
processes by memory, appends a timestamped entry to health_log.txt (with log
rotation), and exits with 0 (healthy), 1 (warning), or 2 (critical).

Options:
  --cpu <percent>      CPU warning threshold (default: 90)
  --mem <percent>      Memory warning threshold (default: 85)
  --disk <percent>     Disk warning threshold (default: 80)
  --log-file <path>    Log file path (default: health_log.txt)
  --max-log-kb <kb>    Rotate log file when larger than this size in KB (default: 1024)
  --json               Output report in JSON format
  -h, --help           Show this help message and exit
EOF
}

is_integer() {
  [[ "$1" =~ ^[0-9]+$ ]]
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --cpu)
      [[ $# -ge 2 ]] && is_integer "$2" || { echo "Invalid --cpu value" >&2; exit 2; }
      CPU_THRESHOLD="$2"
      shift 2
      ;;
    --mem)
      [[ $# -ge 2 ]] && is_integer "$2" || { echo "Invalid --mem value" >&2; exit 2; }
      MEM_THRESHOLD="$2"
      shift 2
      ;;
    --disk)
      [[ $# -ge 2 ]] && is_integer "$2" || { echo "Invalid --disk value" >&2; exit 2; }
      DISK_THRESHOLD="$2"
      shift 2
      ;;
    --log-file)
      [[ $# -ge 2 ]] || { echo "Missing --log-file value" >&2; exit 2; }
      LOG_FILE="$2"
      shift 2
      ;;
    --max-log-kb)
      [[ $# -ge 2 ]] && is_integer "$2" || { echo "Invalid --max-log-kb value" >&2; exit 2; }
      MAX_LOG_KB="$2"
      shift 2
      ;;
    --json)
      JSON_OUTPUT=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

rotate_logs() {
  local file="$1"
  [[ -f "$file" ]] || return 0

  local size_kb
  size_kb=$(du -k "$file" | awk '{print $1}')
  if (( size_kb < MAX_LOG_KB )); then
    return 0
  fi

  local i
  for (( i = MAX_ROTATIONS; i >= 2; i-- )); do
    local prev=$(( i - 1 ))
    if [[ -f "${file}.${prev}" ]]; then
      mv "${file}.${prev}" "${file}.${i}"
    fi
  done
  mv "$file" "${file}.1"
}

get_cpu_usage() {
  if [[ -r /proc/stat ]]; then
    local cpu1 user1 nice1 sys1 idle1 iowait1 irq1 softirq1 steal1
    local cpu2 user2 nice2 sys2 idle2 iowait2 irq2 softirq2 steal2
    read -r cpu1 user1 nice1 sys1 idle1 iowait1 irq1 softirq1 steal1 _ < /proc/stat
    sleep 0.2
    read -r cpu2 user2 nice2 sys2 idle2 iowait2 irq2 softirq2 steal2 _ < /proc/stat
    local idle_delta=$(( (idle2 + iowait2) - (idle1 + iowait1) ))
    local total1=$(( user1 + nice1 + sys1 + idle1 + iowait1 + irq1 + softirq1 + steal1 ))
    local total2=$(( user2 + nice2 + sys2 + idle2 + iowait2 + irq2 + softirq2 + steal2 ))
    local total_delta=$(( total2 - total1 ))
    if (( total_delta > 0 )); then
      echo $(( (100 * (total_delta - idle_delta)) / total_delta ))
    else
      echo 0
    fi
  else
    # macOS fallback
    top -l 1 -n 0 | awk '/CPU usage/ {gsub(/%/, "", $3); gsub(/%/, "", $5); printf "%.0f\n", $3 + $5}'
  fi
}

get_mem_usage() {
  if [[ -r /proc/meminfo ]]; then
    awk '/MemTotal:/ {t=$2} /MemAvailable:/ {a=$2} END {if (t > 0) printf "%.0f\n", ((t - a) * 100) / t; else print 0}' /proc/meminfo
  else
    # macOS fallback
    local page_size total_bytes used_pages
    page_size=$(sysctl -n hw.pagesize)
    total_bytes=$(sysctl -n hw.memsize)
    used_pages=$(vm_stat | awk '/Pages active|Pages wired down/ {gsub(/\./, "", $NF); sum += $NF} END {print sum}')
    awk -v u="$used_pages" -v p="$page_size" -v t="$total_bytes" 'BEGIN {if (t > 0) printf "%.0f\n", (u * p * 100) / t; else print 0}'
  fi
}

get_load_avg() {
  if [[ -r /proc/loadavg ]]; then
    awk '{print $1", "$2", "$3}' /proc/loadavg
  else
    sysctl -n vm.loadavg | awk '{print $2", "$3", "$4}'
  fi
}

get_disk_lines() {
  df -P -k | awk 'NR > 1 && $1 !~ /^(tmpfs|devtmpfs|overlay|map|devfs)$/ {gsub(/%/, "", $5); print $6" "$5}'
}

get_top_processes() {
  ps -eo pid,comm,%mem --sort=-%mem 2>/dev/null | awk 'NR > 1 && NR <= 6 {printf "%s:%s:%s%%\n", $1, $2, $3}' \
    || ps -axo pid,comm,%mem -r | awk 'NR > 1 && NR <= 6 {printf "%s:%s:%s%%\n", $1, $2, $3}'
}

TIMESTAMP=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
CPU_PCT=$(get_cpu_usage)
MEM_PCT=$(get_mem_usage)
LOAD_AVG=$(get_load_avg)
DISK_LINES=$(get_disk_lines)
TOP_PROCS=$(get_top_processes)

EXIT_CODE=0
WARNINGS=()

check_threshold() {
  local name="$1"
  local value="$2"
  local warn_limit="$3"
  local crit_limit=$(( warn_limit + CRITICAL_OFFSET ))
  if (( crit_limit > 95 )); then
    crit_limit=95
  fi

  if (( value >= crit_limit )); then
    WARNINGS+=("[WARNING] ${name} usage is CRITICAL: ${value}% (threshold: ${warn_limit}%)")
    EXIT_CODE=2
  elif (( value >= warn_limit )); then
    WARNINGS+=("[WARNING] ${name} usage exceeded threshold: ${value}% (threshold: ${warn_limit}%)")
    if (( EXIT_CODE < 1 )); then
      EXIT_CODE=1
    fi
  fi
}

check_threshold "CPU" "$CPU_PCT" "$CPU_THRESHOLD"
check_threshold "Memory" "$MEM_PCT" "$MEM_THRESHOLD"

MAX_DISK_PCT=0
DISK_SUMMARY=""
while IFS=' ' read -r mount pct; do
  [[ -n "$mount" ]] || continue
  DISK_SUMMARY+="${mount}=${pct}% "
  if (( pct > MAX_DISK_PCT )); then
    MAX_DISK_PCT="$pct"
  fi
  check_threshold "Disk (${mount})" "$pct" "$DISK_THRESHOLD"
done <<< "$DISK_LINES"

STATUS="healthy"
if (( EXIT_CODE == 1 )); then
  STATUS="warning"
elif (( EXIT_CODE == 2 )); then
  STATUS="critical"
fi

rotate_logs "$LOG_FILE"

if [[ "$JSON_OUTPUT" == "true" ]]; then
  PROCS_JSON=$(printf '%s\n' "$TOP_PROCS" | awk 'NF {printf "%s\"%s\"", (NR>1?",":""), $0}')
  DISKS_JSON=$(printf '%s\n' "$DISK_LINES" | awk 'NF {printf "%s{\"mount\":\"%s\",\"usage_pct\":%s}", (NR>1?",":""), $1, $2}')
  WARN_JSON=""
  if (( ${#WARNINGS[@]} > 0 )); then
    WARN_JSON=$(printf '%s\n' "${WARNINGS[@]}" | awk '{gsub(/"/, "\\\""); printf "%s\"%s\"", (NR>1?",":""), $0}')
  fi

  OUTPUT=$(printf '{"timestamp":"%s","status":"%s","exit_code":%d,"cpu_pct":%d,"mem_pct":%d,"max_disk_pct":%d,"load_avg":"%s","disks":[%s],"top_processes":[%s],"warnings":[%s]}\n' \
    "$TIMESTAMP" "$STATUS" "$EXIT_CODE" "$CPU_PCT" "$MEM_PCT" "$MAX_DISK_PCT" "$LOAD_AVG" "$DISKS_JSON" "$PROCS_JSON" "$WARN_JSON")
  printf '%s\n' "$OUTPUT" | tee -a "$LOG_FILE"
else
  {
    printf '=== System Health Report [%s] (status=%s) ===\n' "$TIMESTAMP" "$STATUS"
    printf 'CPU Usage:    %s%% (threshold: %s%%)\n' "$CPU_PCT" "$CPU_THRESHOLD"
    printf 'Memory Usage: %s%% (threshold: %s%%)\n' "$MEM_PCT" "$MEM_THRESHOLD"
    printf 'Load Average: %s\n' "$LOAD_AVG"
    printf 'Disk Usage:   %s\n' "${DISK_SUMMARY:-N/A}"
    printf 'Top 5 Processes by Memory (PID:CMD:MEM):\n'
    printf '%s\n' "$TOP_PROCS" | sed 's/^/  - /'
    if (( ${#WARNINGS[@]} > 0 )); then
      printf '%s\n' "${WARNINGS[@]}"
    fi
    printf '\n'
  } | tee -a "$LOG_FILE"
fi

exit "$EXIT_CODE"
