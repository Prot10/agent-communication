#!/usr/bin/env bash
# Set the native GitHub issue status (Backlog, Todo, In progress, In review,
# Done, Not planned, Duplicate). gh has no flag for it yet, so this calls the
# GraphQL `setIssueStatus` mutation. Usage: scripts/issue-status.sh 123 "In progress"
set -euo pipefail

if [ $# -ne 2 ]; then
  echo "usage: $0 <issue-number> <status>" >&2
  exit 2
fi
number="$1"
status="$2"
repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
owner="${repo%/*}"
name="${repo#*/}"

read -r issue_id status_id < <(gh api graphql \
  -f owner="$owner" -f name="$name" -F number="$number" -f status="$status" \
  -f query='query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){id} planningStatuses(first:20){nodes{id name}}}}' \
  --jq "[.data.repository.issue.id, (.data.repository.planningStatuses.nodes[] | select(.name == \"$status\") | .id)] | @tsv")

if [ -z "${status_id:-}" ]; then
  echo "unknown status: $status" >&2
  exit 1
fi

gh api graphql -f issue="$issue_id" -f status="$status_id" \
  -f query='mutation($issue:ID!,$status:ID!){setIssueStatus(input:{issueId:$issue,statusId:$status}){issue{number status{name}}}}' \
  --jq '"#\(.data.setIssueStatus.issue.number) → \(.data.setIssueStatus.issue.status.name)"'
