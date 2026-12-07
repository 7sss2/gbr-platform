
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "appeals": {
                  Row: {
                    "application_id": string,"created_at": string,"id": string,"reason": string,"status": string
                  }
                  Insert: {
                    "application_id": string,"created_at"?: string,"id"?: string,"reason": string,"status"?: string
                  }
                  Update: {
                    "application_id"?: string,"created_at"?: string,"id"?: string,"reason"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "appeals_application_id_fkey"
      columns: ["application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["id"]
    }
                  ]
                },"applications": {
                  Row: {
                    "applicant_id": string,"application_number": string | null,"assigned_expert_id": string | null,"category_id": string | null,"city": string | null,"country_code": string | null,"created_at": string,"current_step": number,"declaration_accepted_at": string | null,"description": string | null,"holder_name": string | null,"id": string,"measurement_unit": string | null,"measurement_value": number | null,"organization_id": string | null,"precheck_result": Json | null,"previous_record_id": string | null,"previous_record_note": string | null,"record_date": string | null,"rules_accepted_at": string | null,"rules_version_id": string | null,"status": Database["public"]['Enums']["application_status"],"submitted_at": string | null,"title": string | null,"updated_at": string,"venue": string | null
                  }
                  Insert: {
                    "applicant_id"?: string,"application_number"?: string | null,"assigned_expert_id"?: string | null,"category_id"?: string | null,"city"?: string | null,"country_code"?: string | null,"created_at"?: string,"current_step"?: number,"declaration_accepted_at"?: string | null,"description"?: string | null,"holder_name"?: string | null,"id"?: string,"measurement_unit"?: string | null,"measurement_value"?: number | null,"organization_id"?: string | null,"precheck_result"?: Json | null,"previous_record_id"?: string | null,"previous_record_note"?: string | null,"record_date"?: string | null,"rules_accepted_at"?: string | null,"rules_version_id"?: string | null,"status"?: Database["public"]['Enums']["application_status"],"submitted_at"?: string | null,"title"?: string | null,"updated_at"?: string,"venue"?: string | null
                  }
                  Update: {
                    "applicant_id"?: string,"application_number"?: string | null,"assigned_expert_id"?: string | null,"category_id"?: string | null,"city"?: string | null,"country_code"?: string | null,"created_at"?: string,"current_step"?: number,"declaration_accepted_at"?: string | null,"description"?: string | null,"holder_name"?: string | null,"id"?: string,"measurement_unit"?: string | null,"measurement_value"?: number | null,"organization_id"?: string | null,"precheck_result"?: Json | null,"previous_record_id"?: string | null,"previous_record_note"?: string | null,"record_date"?: string | null,"rules_accepted_at"?: string | null,"rules_version_id"?: string | null,"status"?: Database["public"]['Enums']["application_status"],"submitted_at"?: string | null,"title"?: string | null,"updated_at"?: string,"venue"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "applications_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "record_categories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "applications_country_code_fkey"
      columns: ["country_code"]
isOneToOne: false
      referencedRelation: "countries"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "applications_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "applications_previous_record_fk"
      columns: ["previous_record_id"]
isOneToOne: false
      referencedRelation: "public_records"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "applications_previous_record_fk"
      columns: ["previous_record_id"]
isOneToOne: false
      referencedRelation: "records"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "applications_rules_version_id_fkey"
      columns: ["rules_version_id"]
isOneToOne: false
      referencedRelation: "rule_versions"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_log": {
                  Row: {
                    "action": string,"actor_id": string | null,"created_at": string,"entity": string,"entity_id": string | null,"id": number,"ip": unknown,"new_value": Json | null,"old_value": Json | null,"reason": string | null,"request_id": string | null
                  }
                  Insert: {
                    "action": string,"actor_id"?: string | null,"created_at"?: string,"entity": string,"entity_id"?: string | null,"id"?: never,"ip"?: unknown,"new_value"?: Json | null,"old_value"?: Json | null,"reason"?: string | null,"request_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"created_at"?: string,"entity"?: string,"entity_id"?: string | null,"id"?: never,"ip"?: unknown,"new_value"?: Json | null,"old_value"?: Json | null,"reason"?: string | null,"request_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"category_requirements": {
                  Row: {
                    "category_id": string,"description": NonNullable<Json>,"evidence_type": Database["public"]['Enums']["evidence_type"],"id": string,"min_count": number,"required": boolean
                  }
                  Insert: {
                    "category_id": string,"description"?: NonNullable<Json>,"evidence_type": Database["public"]['Enums']["evidence_type"],"id"?: string,"min_count"?: number,"required"?: boolean
                  }
                  Update: {
                    "category_id"?: string,"description"?: NonNullable<Json>,"evidence_type"?: Database["public"]['Enums']["evidence_type"],"id"?: string,"min_count"?: number,"required"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "category_requirements_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "record_categories"
      referencedColumns: ["id"]
    }
                  ]
                },"certificate_counters": {
                  Row: {
                    "last_value": number,"year": number
                  }
                  Insert: {
                    "last_value": number,"year": number
                  }
                  Update: {
                    "last_value"?: number,"year"?: number
                  }
                  Relationships: [
                    
                  ]
                },"certificates": {
                  Row: {
                    "certificate_number": string,"id": string,"issued_at": string,"pdf_path": string | null,"record_pk": string,"replaced_by": string | null,"revoke_reason": string | null,"revoked_at": string | null,"revoked_by": string | null,"signature": string | null
                  }
                  Insert: {
                    "certificate_number": string,"id"?: string,"issued_at"?: string,"pdf_path"?: string | null,"record_pk": string,"replaced_by"?: string | null,"revoke_reason"?: string | null,"revoked_at"?: string | null,"revoked_by"?: string | null,"signature"?: string | null
                  }
                  Update: {
                    "certificate_number"?: string,"id"?: string,"issued_at"?: string,"pdf_path"?: string | null,"record_pk"?: string,"replaced_by"?: string | null,"revoke_reason"?: string | null,"revoked_at"?: string | null,"revoked_by"?: string | null,"signature"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "certificates_record_pk_fkey"
      columns: ["record_pk"]
isOneToOne: false
      referencedRelation: "public_records"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "certificates_record_pk_fkey"
      columns: ["record_pk"]
isOneToOne: false
      referencedRelation: "records"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "certificates_replaced_by_fkey"
      columns: ["replaced_by"]
isOneToOne: false
      referencedRelation: "certificates"
      referencedColumns: ["id"]
    }
                  ]
                },"committee_reviews": {
                  Row: {
                    "application_id": string,"comment": string | null,"created_at": string,"id": string,"member_id": string,"vote": Database["public"]['Enums']["committee_vote"]
                  }
                  Insert: {
                    "application_id": string,"comment"?: string | null,"created_at"?: string,"id"?: string,"member_id"?: string,"vote": Database["public"]['Enums']["committee_vote"]
                  }
                  Update: {
                    "application_id"?: string,"comment"?: string | null,"created_at"?: string,"id"?: string,"member_id"?: string,"vote"?: Database["public"]['Enums']["committee_vote"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "committee_reviews_application_id_fkey"
      columns: ["application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["id"]
    }
                  ]
                },"consents": {
                  Row: {
                    "granted_at": string,"id": string,"ip": unknown,"policy_version": string,"purpose": Database["public"]['Enums']["consent_purpose"],"subject_kind": string,"user_agent": string | null,"user_id": string | null,"withdrawn_at": string | null,"witness_id": string | null
                  }
                  Insert: {
                    "granted_at": string,"id"?: string,"ip"?: unknown,"policy_version": string,"purpose": Database["public"]['Enums']["consent_purpose"],"subject_kind": string,"user_agent"?: string | null,"user_id"?: string | null,"withdrawn_at"?: string | null,"witness_id"?: string | null
                  }
                  Update: {
                    "granted_at"?: string,"id"?: string,"ip"?: unknown,"policy_version"?: string,"purpose"?: Database["public"]['Enums']["consent_purpose"],"subject_kind"?: string,"user_agent"?: string | null,"user_id"?: string | null,"withdrawn_at"?: string | null,"witness_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "consents_policy_version_fkey"
      columns: ["policy_version"]
isOneToOne: false
      referencedRelation: "policy_versions"
      referencedColumns: ["version"]
    },{
      foreignKeyName: "consents_witness_id_fkey"
      columns: ["witness_id"]
isOneToOne: false
      referencedRelation: "witnesses"
      referencedColumns: ["id"]
    }
                  ]
                },"countries": {
                  Row: {
                    "code": string,"name": NonNullable<Json>,"region": string | null
                  }
                  Insert: {
                    "code": string,"name": NonNullable<Json>,"region"?: string | null
                  }
                  Update: {
                    "code"?: string,"name"?: NonNullable<Json>,"region"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"evidence_comments": {
                  Row: {
                    "author_id": string,"body": string,"created_at": string,"evidence_file_id": string,"id": string
                  }
                  Insert: {
                    "author_id"?: string,"body": string,"created_at"?: string,"evidence_file_id": string,"id"?: string
                  }
                  Update: {
                    "author_id"?: string,"body"?: string,"created_at"?: string,"evidence_file_id"?: string,"id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "evidence_comments_evidence_file_id_fkey"
      columns: ["evidence_file_id"]
isOneToOne: false
      referencedRelation: "evidence_files"
      referencedColumns: ["id"]
    }
                  ]
                },"evidence_files": {
                  Row: {
                    "application_id": string,"created_at": string,"created_by": string,"current_version_id": string | null,"evidence_number": string,"evidence_type": Database["public"]['Enums']["evidence_type"],"id": string,"status": Database["public"]['Enums']["evidence_status"],"title": string | null,"updated_at": string
                  }
                  Insert: {
                    "application_id": string,"created_at"?: string,"created_by"?: string,"current_version_id"?: string | null,"evidence_number"?: string,"evidence_type": Database["public"]['Enums']["evidence_type"],"id"?: string,"status"?: Database["public"]['Enums']["evidence_status"],"title"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "application_id"?: string,"created_at"?: string,"created_by"?: string,"current_version_id"?: string | null,"evidence_number"?: string,"evidence_type"?: Database["public"]['Enums']["evidence_type"],"id"?: string,"status"?: Database["public"]['Enums']["evidence_status"],"title"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "evidence_files_application_id_fkey"
      columns: ["application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "evidence_files_current_version_fk"
      columns: ["current_version_id"]
isOneToOne: false
      referencedRelation: "evidence_versions"
      referencedColumns: ["id"]
    }
                  ]
                },"evidence_hash_checks": {
                  Row: {
                    "checked_at": string,"server_sha256": string | null,"verified": boolean,"version_id": string
                  }
                  Insert: {
                    "checked_at"?: string,"server_sha256"?: string | null,"verified": boolean,"version_id": string
                  }
                  Update: {
                    "checked_at"?: string,"server_sha256"?: string | null,"verified"?: boolean,"version_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "evidence_hash_checks_version_id_fkey"
      columns: ["version_id"]
isOneToOne: true
      referencedRelation: "evidence_versions"
      referencedColumns: ["id"]
    }
                  ]
                },"evidence_requests": {
                  Row: {
                    "application_id": string,"created_at": string,"due_at": string | null,"id": string,"message": string,"reminded_at": string | null,"requested_by": string,"resolved_at": string | null
                  }
                  Insert: {
                    "application_id": string,"created_at"?: string,"due_at"?: string | null,"id"?: string,"message": string,"reminded_at"?: string | null,"requested_by": string,"resolved_at"?: string | null
                  }
                  Update: {
                    "application_id"?: string,"created_at"?: string,"due_at"?: string | null,"id"?: string,"message"?: string,"reminded_at"?: string | null,"requested_by"?: string,"resolved_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "evidence_requests_application_id_fkey"
      columns: ["application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["id"]
    }
                  ]
                },"evidence_versions": {
                  Row: {
                    "created_at": string,"evidence_file_id": string,"file_name": string,"id": string,"mime_type": string,"sha256": string,"size_bytes": number,"storage_path": string,"uploaded_by": string,"version": number
                  }
                  Insert: {
                    "created_at"?: string,"evidence_file_id": string,"file_name": string,"id"?: string,"mime_type": string,"sha256": string,"size_bytes": number,"storage_path": string,"uploaded_by": string,"version": number
                  }
                  Update: {
                    "created_at"?: string,"evidence_file_id"?: string,"file_name"?: string,"id"?: string,"mime_type"?: string,"sha256"?: string,"size_bytes"?: number,"storage_path"?: string,"uploaded_by"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "evidence_versions_evidence_file_id_fkey"
      columns: ["evidence_file_id"]
isOneToOne: false
      referencedRelation: "evidence_files"
      referencedColumns: ["id"]
    }
                  ]
                },"expert_reviews": {
                  Row: {
                    "application_id": string,"assessment": string,"created_at": string,"expert_id": string,"id": string,"recommendation": Database["public"]['Enums']["review_recommendation"]
                  }
                  Insert: {
                    "application_id": string,"assessment": string,"created_at"?: string,"expert_id": string,"id"?: string,"recommendation": Database["public"]['Enums']["review_recommendation"]
                  }
                  Update: {
                    "application_id"?: string,"assessment"?: string,"created_at"?: string,"expert_id"?: string,"id"?: string,"recommendation"?: Database["public"]['Enums']["review_recommendation"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "expert_reviews_application_id_fkey"
      columns: ["application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["id"]
    }
                  ]
                },"languages": {
                  Row: {
                    "code": string,"enabled": boolean,"name": string
                  }
                  Insert: {
                    "code": string,"enabled"?: boolean,"name": string
                  }
                  Update: {
                    "code"?: string,"enabled"?: boolean,"name"?: string
                  }
                  Relationships: [
                    
                  ]
                },"messages": {
                  Row: {
                    "application_id": string,"body": string,"created_at": string,"id": string,"read_at": string | null,"sender_id": string
                  }
                  Insert: {
                    "application_id": string,"body": string,"created_at"?: string,"id"?: string,"read_at"?: string | null,"sender_id"?: string
                  }
                  Update: {
                    "application_id"?: string,"body"?: string,"created_at"?: string,"id"?: string,"read_at"?: string | null,"sender_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "messages_application_id_fkey"
      columns: ["application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["id"]
    }
                  ]
                },"news": {
                  Row: {
                    "body": NonNullable<Json>,"cover_path": string | null,"created_at": string,"id": string,"published": boolean,"published_at": string,"slug": string,"title": NonNullable<Json>,"updated_at": string
                  }
                  Insert: {
                    "body"?: NonNullable<Json>,"cover_path"?: string | null,"created_at"?: string,"id"?: string,"published"?: boolean,"published_at"?: string,"slug": string,"title": NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "body"?: NonNullable<Json>,"cover_path"?: string | null,"created_at"?: string,"id"?: string,"published"?: boolean,"published_at"?: string,"slug"?: string,"title"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"notifications": {
                  Row: {
                    "created_at": string,"delivered_at": string | null,"emailed_at": string | null,"id": string,"payload": NonNullable<Json>,"pushed_at": string | null,"read_at": string | null,"type": string,"user_id": string
                  }
                  Insert: {
                    "created_at"?: string,"delivered_at"?: string | null,"emailed_at"?: string | null,"id"?: string,"payload"?: NonNullable<Json>,"pushed_at"?: string | null,"read_at"?: string | null,"type": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"delivered_at"?: string | null,"emailed_at"?: string | null,"id"?: string,"payload"?: NonNullable<Json>,"pushed_at"?: string | null,"read_at"?: string | null,"type"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"organizations": {
                  Row: {
                    "country_code": string | null,"created_at": string,"id": string,"name": string,"owner_id": string,"registration_number": string | null,"updated_at": string
                  }
                  Insert: {
                    "country_code"?: string | null,"created_at"?: string,"id"?: string,"name": string,"owner_id"?: string,"registration_number"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "country_code"?: string | null,"created_at"?: string,"id"?: string,"name"?: string,"owner_id"?: string,"registration_number"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "organizations_country_code_fkey"
      columns: ["country_code"]
isOneToOne: false
      referencedRelation: "countries"
      referencedColumns: ["code"]
    }
                  ]
                },"payments": {
                  Row: {
                    "amount": number,"application_id": string,"created_at": string,"currency": string,"failure_reason": string | null,"id": string,"receipt_url": string | null,"refund_reason": string | null,"refunded_at": string | null,"refunded_by": string | null,"status": Database["public"]['Enums']["payment_status"],"stripe_payment_intent": string | null,"stripe_refund_id": string | null,"stripe_session_id": string | null,"updated_at": string
                  }
                  Insert: {
                    "amount": number,"application_id": string,"created_at"?: string,"currency": string,"failure_reason"?: string | null,"id"?: string,"receipt_url"?: string | null,"refund_reason"?: string | null,"refunded_at"?: string | null,"refunded_by"?: string | null,"status"?: Database["public"]['Enums']["payment_status"],"stripe_payment_intent"?: string | null,"stripe_refund_id"?: string | null,"stripe_session_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "amount"?: number,"application_id"?: string,"created_at"?: string,"currency"?: string,"failure_reason"?: string | null,"id"?: string,"receipt_url"?: string | null,"refund_reason"?: string | null,"refunded_at"?: string | null,"refunded_by"?: string | null,"status"?: Database["public"]['Enums']["payment_status"],"stripe_payment_intent"?: string | null,"stripe_refund_id"?: string | null,"stripe_session_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "payments_application_id_fkey"
      columns: ["application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["id"]
    }
                  ]
                },"policy_versions": {
                  Row: {
                    "published_at": string,"sha256": string,"url": string,"version": string
                  }
                  Insert: {
                    "published_at"?: string,"sha256": string,"url": string,"version": string
                  }
                  Update: {
                    "published_at"?: string,"sha256"?: string,"url"?: string,"version"?: string
                  }
                  Relationships: [
                    
                  ]
                },"profiles": {
                  Row: {
                    "applicant_type": Database["public"]['Enums']["applicant_type"],"country_code": string | null,"created_at": string,"deleted_at": string | null,"full_name": string | null,"id": string,"locale": string,"phone": string | null,"updated_at": string
                  }
                  Insert: {
                    "applicant_type"?: Database["public"]['Enums']["applicant_type"],"country_code"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"full_name"?: string | null,"id": string,"locale"?: string,"phone"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "applicant_type"?: Database["public"]['Enums']["applicant_type"],"country_code"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"full_name"?: string | null,"id"?: string,"locale"?: string,"phone"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "profiles_country_code_fkey"
      columns: ["country_code"]
isOneToOne: false
      referencedRelation: "countries"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "profiles_locale_fkey"
      columns: ["locale"]
isOneToOne: false
      referencedRelation: "languages"
      referencedColumns: ["code"]
    }
                  ]
                },"push_tokens": {
                  Row: {
                    "platform": string,"token": string,"updated_at": string,"user_id": string
                  }
                  Insert: {
                    "platform": string,"token": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "platform"?: string,"token"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"rate_limits": {
                  Row: {
                    "hits": number,"key": string,"window_start": string
                  }
                  Insert: {
                    "hits": number,"key": string,"window_start": string
                  }
                  Update: {
                    "hits"?: number,"key"?: string,"window_start"?: string
                  }
                  Relationships: [
                    
                  ]
                },"record_categories": {
                  Row: {
                    "active": boolean,"created_at": string,"currency": string,"description": NonNullable<Json>,"fee_individual": number,"fee_organization": number,"id": string,"min_witnesses": number,"name": NonNullable<Json>,"slug": string,"sort_order": number | null,"updated_at": string
                  }
                  Insert: {
                    "active"?: boolean,"created_at"?: string,"currency"?: string,"description"?: NonNullable<Json>,"fee_individual": number,"fee_organization": number,"id"?: string,"min_witnesses"?: number,"name": NonNullable<Json>,"slug": string,"sort_order"?: number | null,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"created_at"?: string,"currency"?: string,"description"?: NonNullable<Json>,"fee_individual"?: number,"fee_organization"?: number,"id"?: string,"min_witnesses"?: number,"name"?: NonNullable<Json>,"slug"?: string,"sort_order"?: number | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"record_history": {
                  Row: {
                    "changed_at": string,"changed_by": string | null,"id": number,"record_pk": string,"snapshot": NonNullable<Json>
                  }
                  Insert: {
                    "changed_at"?: string,"changed_by"?: string | null,"id"?: never,"record_pk": string,"snapshot": NonNullable<Json>
                  }
                  Update: {
                    "changed_at"?: string,"changed_by"?: string | null,"id"?: never,"record_pk"?: string,"snapshot"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "record_history_record_pk_fkey"
      columns: ["record_pk"]
isOneToOne: false
      referencedRelation: "public_records"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "record_history_record_pk_fkey"
      columns: ["record_pk"]
isOneToOne: false
      referencedRelation: "records"
      referencedColumns: ["id"]
    }
                  ]
                },"record_id_counters": {
                  Row: {
                    "country_code": string,"last_value": number,"year": number
                  }
                  Insert: {
                    "country_code": string,"last_value": number,"year": number
                  }
                  Update: {
                    "country_code"?: string,"last_value"?: number,"year"?: number
                  }
                  Relationships: [
                    
                  ]
                },"record_requests": {
                  Row: {
                    "age": number | null,"anonymised_at": string | null,"applicant_id": string,"created_at": string,"description": string,"email": string,"first_name": string,"guardian_consent": boolean,"guardian_name": string | null,"guardian_phone": string | null,"id": string,"inbox_emailed_at": string | null,"last_name": string,"phone": string,"staff_note": string | null,"status": Database["public"]['Enums']["request_status"],"updated_at": string
                  }
                  Insert: {
                    "age"?: number | null,"anonymised_at"?: string | null,"applicant_id": string,"created_at"?: string,"description": string,"email": string,"first_name": string,"guardian_consent"?: boolean,"guardian_name"?: string | null,"guardian_phone"?: string | null,"id"?: string,"inbox_emailed_at"?: string | null,"last_name": string,"phone": string,"staff_note"?: string | null,"status"?: Database["public"]['Enums']["request_status"],"updated_at"?: string
                  }
                  Update: {
                    "age"?: number | null,"anonymised_at"?: string | null,"applicant_id"?: string,"created_at"?: string,"description"?: string,"email"?: string,"first_name"?: string,"guardian_consent"?: boolean,"guardian_name"?: string | null,"guardian_phone"?: string | null,"id"?: string,"inbox_emailed_at"?: string | null,"last_name"?: string,"phone"?: string,"staff_note"?: string | null,"status"?: Database["public"]['Enums']["request_status"],"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"records": {
                  Row: {
                    "application_id": string,"category_id": string | null,"country_code": string | null,"date_text": string | null,"holder_name": string,"id": string,"location": string | null,"photo_path": string | null,"public_summary": NonNullable<Json>,"public_title": NonNullable<Json>,"published": boolean,"record_date": string | null,"record_id": string,"registered_at": string,"result": string | null,"status": Database["public"]['Enums']["record_status"],"status_changed_at": string,"status_reason": string | null,"updated_at": string
                  }
                  Insert: {
                    "application_id": string,"category_id"?: string | null,"country_code"?: string | null,"date_text"?: string | null,"holder_name": string,"id"?: string,"location"?: string | null,"photo_path"?: string | null,"public_summary"?: NonNullable<Json>,"public_title": NonNullable<Json>,"published"?: boolean,"record_date"?: string | null,"record_id": string,"registered_at"?: string,"result"?: string | null,"status"?: Database["public"]['Enums']["record_status"],"status_changed_at"?: string,"status_reason"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "application_id"?: string,"category_id"?: string | null,"country_code"?: string | null,"date_text"?: string | null,"holder_name"?: string,"id"?: string,"location"?: string | null,"photo_path"?: string | null,"public_summary"?: NonNullable<Json>,"public_title"?: NonNullable<Json>,"published"?: boolean,"record_date"?: string | null,"record_id"?: string,"registered_at"?: string,"result"?: string | null,"status"?: Database["public"]['Enums']["record_status"],"status_changed_at"?: string,"status_reason"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_application_id_fkey"
      columns: ["application_id"]
isOneToOne: true
      referencedRelation: "applications"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "records_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "record_categories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "records_country_code_fkey"
      columns: ["country_code"]
isOneToOne: false
      referencedRelation: "countries"
      referencedColumns: ["code"]
    }
                  ]
                },"rule_versions": {
                  Row: {
                    "body": NonNullable<Json>,"id": string,"published_at": string | null,"version": string
                  }
                  Insert: {
                    "body": NonNullable<Json>,"id"?: string,"published_at"?: string | null,"version": string
                  }
                  Update: {
                    "body"?: NonNullable<Json>,"id"?: string,"published_at"?: string | null,"version"?: string
                  }
                  Relationships: [
                    
                  ]
                },"settings": {
                  Row: {
                    "key": string,"value": NonNullable<Json>
                  }
                  Insert: {
                    "key": string,"value": NonNullable<Json>
                  }
                  Update: {
                    "key"?: string,"value"?: NonNullable<Json>
                  }
                  Relationships: [
                    
                  ]
                },"staff_roles": {
                  Row: {
                    "country_code": string | null,"created_at": string,"role": Database["public"]['Enums']["staff_role"],"user_id": string
                  }
                  Insert: {
                    "country_code"?: string | null,"created_at"?: string,"role": Database["public"]['Enums']["staff_role"],"user_id": string
                  }
                  Update: {
                    "country_code"?: string | null,"created_at"?: string,"role"?: Database["public"]['Enums']["staff_role"],"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "staff_roles_country_code_fkey"
      columns: ["country_code"]
isOneToOne: false
      referencedRelation: "countries"
      referencedColumns: ["code"]
    }
                  ]
                },"status_transitions": {
                  Row: {
                    "actor": string,"from_status": Database["public"]['Enums']["application_status"],"to_status": Database["public"]['Enums']["application_status"]
                  }
                  Insert: {
                    "actor": string,"from_status": Database["public"]['Enums']["application_status"],"to_status": Database["public"]['Enums']["application_status"]
                  }
                  Update: {
                    "actor"?: string,"from_status"?: Database["public"]['Enums']["application_status"],"to_status"?: Database["public"]['Enums']["application_status"]
                  }
                  Relationships: [
                    
                  ]
                },"stripe_events": {
                  Row: {
                    "id": string,"received_at": string,"type": string
                  }
                  Insert: {
                    "id": string,"received_at"?: string,"type": string
                  }
                  Update: {
                    "id"?: string,"received_at"?: string,"type"?: string
                  }
                  Relationships: [
                    
                  ]
                },"witness_invites": {
                  Row: {
                    "expires_at": string,"invited_at": string,"token_hash": string,"witness_id": string
                  }
                  Insert: {
                    "expires_at": string,"invited_at"?: string,"token_hash": string,"witness_id": string
                  }
                  Update: {
                    "expires_at"?: string,"invited_at"?: string,"token_hash"?: string,"witness_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "witness_invites_witness_id_fkey"
      columns: ["witness_id"]
isOneToOne: true
      referencedRelation: "witnesses"
      referencedColumns: ["id"]
    }
                  ]
                },"witness_statements": {
                  Row: {
                    "confirmed_presence": boolean,"id": string,"id_last4": string | null,"ip": unknown,"signed_at": string,"statement": string | null,"user_agent": string | null,"witness_email": string,"witness_id": string,"witness_name": string
                  }
                  Insert: {
                    "confirmed_presence": boolean,"id"?: string,"id_last4"?: string | null,"ip"?: unknown,"signed_at"?: string,"statement"?: string | null,"user_agent"?: string | null,"witness_email": string,"witness_id": string,"witness_name": string
                  }
                  Update: {
                    "confirmed_presence"?: boolean,"id"?: string,"id_last4"?: string | null,"ip"?: unknown,"signed_at"?: string,"statement"?: string | null,"user_agent"?: string | null,"witness_email"?: string,"witness_id"?: string,"witness_name"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "witness_statements_witness_id_fkey"
      columns: ["witness_id"]
isOneToOne: true
      referencedRelation: "witnesses"
      referencedColumns: ["id"]
    }
                  ]
                },"witnesses": {
                  Row: {
                    "application_id": string,"created_at": string,"email": string,"full_name": string,"id": string,"phone": string | null,"status": Database["public"]['Enums']["witness_status"],"updated_at": string
                  }
                  Insert: {
                    "application_id": string,"created_at"?: string,"email": string,"full_name": string,"id"?: string,"phone"?: string | null,"status"?: Database["public"]['Enums']["witness_status"],"updated_at"?: string
                  }
                  Update: {
                    "application_id"?: string,"created_at"?: string,"email"?: string,"full_name"?: string,"id"?: string,"phone"?: string | null,"status"?: Database["public"]['Enums']["witness_status"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "witnesses_application_id_fkey"
      columns: ["application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "public_news": {
                  Row: {
                    "body": Json | null,"cover_path": string | null,"published_at": string | null,"slug": string | null,"title": Json | null
                  }
                  Insert: {
                           "body"?: Json | null,"cover_path"?: string | null,"published_at"?: string | null,"slug"?: string | null,"title"?: Json | null
                         }
                        Update: {
                           "body"?: Json | null,"cover_path"?: string | null,"published_at"?: string | null,"slug"?: string | null,"title"?: Json | null
                         }
                        Relationships: [
                    
                  ]
                },"public_records": {
                  Row: {
                    "category_name": Json | null,"category_slug": string | null,"category_sort": number | null,"certificate_number": string | null,"country_code": string | null,"date_text": string | null,"holder_name": string | null,"id": string | null,"location": string | null,"photo_path": string | null,"public_summary": Json | null,"public_title": Json | null,"record_date": string | null,"record_id": string | null,"registered_at": string | null,"result": string | null,"status": Database["public"]['Enums']["record_status"] | null,"status_changed_at": string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_country_code_fkey"
      columns: ["country_code"]
isOneToOne: false
      referencedRelation: "countries"
      referencedColumns: ["code"]
    }
                  ]
                }
          }
          Functions: {
            "admin_settings":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"allocate_certificate_number":
{ Args: { "p_year": number }; Returns: string
                           },
"allocate_record_id":
{ Args: { "p_country": string,"p_year": number }; Returns: string
                           },
"anonymise_record_requests":
{ Args: { "p_user": string }; Returns: number
                           },
"applicant_can_edit_evidence":
{ Args: { "p_app": string }; Returns: boolean
                           },
"application_accepts_messages":
{ Args: { "p_app": string }; Returns: boolean
                           },
"application_fee":
{ Args: { "p_app": string }; Returns: {
              "amount": number,"currency": string
            }[]
                           },
"assign_expert":
{ Args: { "p_app": string,"p_expert": string }; Returns: {
              "applicant_id": string,
"application_number": string | null,
"assigned_expert_id": string | null,
"category_id": string | null,
"city": string | null,
"country_code": string | null,
"created_at": string,
"current_step": number,
"declaration_accepted_at": string | null,
"description": string | null,
"holder_name": string | null,
"id": string,
"measurement_unit": string | null,
"measurement_value": number | null,
"organization_id": string | null,
"precheck_result": Json | null,
"previous_record_id": string | null,
"previous_record_note": string | null,
"record_date": string | null,
"rules_accepted_at": string | null,
"rules_version_id": string | null,
"status": Database["public"]['Enums']["application_status"],
"submitted_at": string | null,
"title": string | null,
"updated_at": string,
"venue": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "applications"
        isOneToOne: true
        isSetofReturn: false
      } },
"audit_log_entities":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"audit_log_list":
{ Args: { "p_filter"?: Json,"p_limit"?: number,"p_offset"?: number }; Returns: {
              "action": string,"actor_email": string,"actor_id": string,"actor_name": string,"created_at": string,"entity": string,"entity_id": string,"id": number,"ip": string,"new_value": Json,"old_value": Json,"reason": string,"total_count": number
            }[]
                           },
"auth_user_by_email":
{ Args: { "p_email": string }; Returns: {
              "email_confirmed_at": string,"has_password": boolean,"id": string,"last_sign_in_at": string
            }[]
                           },
"auth_user_has_password":
{ Args: { "u": unknown }; Returns: boolean
                           },
"can_assess_application":
{ Args: { "p_app": string }; Returns: boolean
                           },
"can_read_application":
{ Args: { "p_app": string }; Returns: boolean
                           },
"can_review_application":
{ Args: { "p_app": string }; Returns: boolean
                           },
"category_drafts_count":
{ Args: { "p_category": string }; Returns: number
                           },
"category_requirements_replace":
{ Args: { "p_category": string,"p_expected": string,"p_rows": Json }; Returns: string
                           },
"category_save":
{ Args: { "p_expected": string,"p_id": string,"p_row": Json }; Returns: {
              "active": boolean,
"created_at": string,
"currency": string,
"description": NonNullable<Json>,
"fee_individual": number,
"fee_organization": number,
"id": string,
"min_witnesses": number,
"name": NonNullable<Json>,
"slug": string,
"sort_order": number | null,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "record_categories"
        isOneToOne: true
        isSetofReturn: false
      } },
"clean_text":
{ Args: { "p": Json,"p_required": boolean }; Returns: Json
                           },
"confirm_witness":
{ Args: { "p_confirmed": boolean,"p_id_last4": string,"p_ip": unknown,"p_policy_version": string,"p_statement": string,"p_token_hash": string,"p_user_agent": string }; Returns: {
              "application_id": string,
"created_at": string,
"email": string,
"full_name": string,
"id": string,
"phone": string | null,
"status": Database["public"]['Enums']["witness_status"],
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "witnesses"
        isOneToOne: true
        isSetofReturn: false
      } },
"consent_give":
{ Args: { "p_purpose": Database["public"]['Enums']["consent_purpose"],"p_version": string }; Returns: undefined
                           },
"consent_status":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"consent_withdraw":
{ Args: { "p_purpose": Database["public"]['Enums']["consent_purpose"] }; Returns: undefined
                           },
"create_record":
{ Args: { "p_app": string }; Returns: {
              "application_id": string,
"category_id": string | null,
"country_code": string | null,
"date_text": string | null,
"holder_name": string,
"id": string,
"location": string | null,
"photo_path": string | null,
"public_summary": NonNullable<Json>,
"public_title": NonNullable<Json>,
"published": boolean,
"record_date": string | null,
"record_id": string,
"registered_at": string,
"result": string | null,
"status": Database["public"]['Enums']["record_status"],
"status_changed_at": string,
"status_reason": string | null,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "records"
        isOneToOne: true
        isSetofReturn: false
      } },
"current_policy_version":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"evidence_object_meta":
{ Args: { "p_path": string }; Returns: Json
                           },
"evidence_path_app":
{ Args: { "p_name": string }; Returns: string
                           },
"evidence_path_file":
{ Args: { "p_name": string }; Returns: string
                           },
"format_identifier":
{ Args: { "p_cc": string,"p_fmt": string,"p_seq": number,"p_year": number }; Returns: string
                           },
"has_country_access":
{ Args: { "cc": string }; Returns: boolean
                           },
"has_current_consent":
{ Args: { "p_purpose"?: Database["public"]['Enums']["consent_purpose"],"p_uid": string }; Returns: boolean
                           },
"has_role":
{ Args: { "r": Database["public"]['Enums']["staff_role"] }; Returns: boolean
                           },
"hit_rate_limit":
{ Args: { "p_key": string,"p_limit": number,"p_window_seconds": number }; Returns: boolean
                           },
"is_staff":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"iso_date":
{ Args: { "p": string }; Returns: string
                           },
"issue_certificate":
{ Args: { "p_record_pk": string }; Returns: {
              "certificate_number": string,
"id": string,
"issued_at": string,
"pdf_path": string | null,
"record_pk": string,
"replaced_by": string | null,
"revoke_reason": string | null,
"revoked_at": string | null,
"revoked_by": string | null,
"signature": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "certificates"
        isOneToOne: true
        isSetofReturn: false
      } },
"like_escape":
{ Args: { "p": string }; Returns: string
                           },
"list_record_requests":
{ Args: Record<PropertyKey, never>; Returns: {
              "age": number | null,
"anonymised_at": string | null,
"applicant_id": string,
"created_at": string,
"description": string,
"email": string,
"first_name": string,
"guardian_consent": boolean,
"guardian_name": string | null,
"guardian_phone": string | null,
"id": string,
"inbox_emailed_at": string | null,
"last_name": string,
"phone": string,
"staff_note": string | null,
"status": Database["public"]['Enums']["request_status"],
"updated_at": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "record_requests"
        isOneToOne: false
        isSetofReturn: true
      } },
"log_action":
{ Args: { "p_action": string,"p_data"?: Json,"p_entity": string,"p_entity_id": string,"p_reason"?: string }; Returns: undefined
                           },
"log_action_as":
{ Args: { "p_action": string,"p_actor"?: string,"p_data"?: Json,"p_entity": string,"p_entity_id": string,"p_ip"?: unknown,"p_reason"?: string,"p_request_id"?: string }; Returns: undefined
                           },
"mark_payment":
{ Args: { "p_failure_reason"?: string,"p_payment_intent"?: string,"p_receipt_url"?: string,"p_session_id": string,"p_status": Database["public"]['Enums']["payment_status"] }; Returns: {
              "amount": number,
"application_id": string,
"created_at": string,
"currency": string,
"failure_reason": string | null,
"id": string,
"receipt_url": string | null,
"refund_reason": string | null,
"refunded_at": string | null,
"refunded_by": string | null,
"status": Database["public"]['Enums']["payment_status"],
"stripe_payment_intent": string | null,
"stripe_refund_id": string | null,
"stripe_session_id": string | null,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "payments"
        isOneToOne: true
        isSetofReturn: false
      } },
"next_evidence_number":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"open_record_request":
{ Args: { "p_id": string }; Returns: {
              "age": number | null,
"anonymised_at": string | null,
"applicant_id": string,
"created_at": string,
"description": string,
"email": string,
"first_name": string,
"guardian_consent": boolean,
"guardian_name": string | null,
"guardian_phone": string | null,
"id": string,
"inbox_emailed_at": string | null,
"last_name": string,
"phone": string,
"staff_note": string | null,
"status": Database["public"]['Enums']["request_status"],
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "record_requests"
        isOneToOne: true
        isSetofReturn: false
      } },
"organization_in_use":
{ Args: { "p_org": string }; Returns: boolean
                           },
"payment_record_refund":
{ Args: { "p_actor": string,"p_payment": string,"p_reason": string,"p_refund_id": string }; Returns: {
              "amount": number,
"application_id": string,
"created_at": string,
"currency": string,
"failure_reason": string | null,
"id": string,
"receipt_url": string | null,
"refund_reason": string | null,
"refunded_at": string | null,
"refunded_by": string | null,
"status": Database["public"]['Enums']["payment_status"],
"stripe_payment_intent": string | null,
"stripe_refund_id": string | null,
"stripe_session_id": string | null,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "payments"
        isOneToOne: true
        isSetofReturn: false
      } },
"payment_refund_check":
{ Args: { "p_payment": string }; Returns: {
              "amount": number,"application_id": string,"currency": string,"payment_intent": string
            }[]
                           },
"payment_refund_failed":
{ Args: { "p_event_id": string,"p_intent": string,"p_reason"?: string,"p_refund_id": string }; Returns: boolean
                           },
"payment_rows":
{ Args: { "p_filter": Json }; Returns: {
              "amount": number,"applicant_email": string,"applicant_name": string,"application_id": string,"application_number": string,"application_status": Database["public"]['Enums']["application_status"],"category_name": Json,"country_code": string,"created_at": string,"currency": string,"failure_reason": string,"id": string,"organization_name": string,"receipt_url": string,"refund_reason": string,"refunded_at": string,"refunded_by_name": string,"status": Database["public"]['Enums']["payment_status"],"stripe_refund_id": string,"updated_at": string
            }[]
                           },
"payments_export":
{ Args: { "p_filter"?: Json }; Returns: {
              "amount": number,"applicant_email": string,"applicant_name": string,"application_id": string,"application_number": string,"application_status": Database["public"]['Enums']["application_status"],"category_name": Json,"country_code": string,"created_at": string,"currency": string,"failure_reason": string,"id": string,"organization_name": string,"receipt_url": string,"refund_reason": string,"refunded_at": string,"refunded_by_name": string,"status": Database["public"]['Enums']["payment_status"],"stripe_refund_id": string,"updated_at": string
            }[]
                           },
"payments_list":
{ Args: { "p_filter"?: Json,"p_limit"?: number,"p_offset"?: number }; Returns: {
              "amount": number,"applicant_email": string,"applicant_name": string,"application_id": string,"application_number": string,"application_status": Database["public"]['Enums']["application_status"],"category_name": Json,"country_code": string,"created_at": string,"currency": string,"failure_reason": string,"id": string,"organization_name": string,"receipt_url": string,"refund_reason": string,"refunded_at": string,"refunded_by_name": string,"status": Database["public"]['Enums']["payment_status"],"stripe_refund_id": string,"total_count": number,"updated_at": string
            }[]
                           },
"policy_placeholder_ensure":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"policy_version_publish":
{ Args: { "p_sha256": string,"p_url": string,"p_version": string }; Returns: undefined
                           },
"record_cancel":
{ Args: { "p_actor": string,"p_reason": string,"p_record": string }; Returns: {
              "application_id": string,
"category_id": string | null,
"country_code": string | null,
"date_text": string | null,
"holder_name": string,
"id": string,
"location": string | null,
"photo_path": string | null,
"public_summary": NonNullable<Json>,
"public_title": NonNullable<Json>,
"published": boolean,
"record_date": string | null,
"record_id": string,
"registered_at": string,
"result": string | null,
"status": Database["public"]['Enums']["record_status"],
"status_changed_at": string,
"status_reason": string | null,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "records"
        isOneToOne: true
        isSetofReturn: false
      } },
"record_create":
{ Args: { "p_actor": string,"p_input": Json }; Returns: string
                           },
"record_detail":
{ Args: { "p_record": string }; Returns: Json
                           },
"record_i18n":
{ Args: { "p": Json,"p_max": number }; Returns: Json
                           },
"record_i18n_input":
{ Args: { "p": Json,"p_max": number }; Returns: Json
                           },
"record_reason":
{ Args: { "p": string }; Returns: string
                           },
"record_set_presentation":
{ Args: { "p_actor": string,"p_changes": Json,"p_reason": string,"p_record": string }; Returns: undefined
                           },
"record_set_published":
{ Args: { "p_actor": string,"p_published": boolean,"p_reason": string,"p_record": string }; Returns: undefined
                           },
"record_stripe_event":
{ Args: { "p_event_id": string,"p_type": string }; Returns: boolean
                           },
"record_text":
{ Args: { "p": Json,"p_max": number,"p_nullable": boolean }; Returns: string
                           },
"record_update":
{ Args: { "p_actor": string,"p_changes": Json,"p_reason": string,"p_record": string }; Returns: {
              "certificate_id": string,"certificate_number": string,"previous_certificate_number": string,"record_id": string,"record_pk": string
            }[]
                           },
"records_list":
{ Args: { "p_filter"?: Json,"p_limit"?: number,"p_offset"?: number }; Returns: {
              "application_id": string,"application_number": string,"category_name": Json,"certificate_has_pdf": boolean,"certificate_number": string,"country_code": string,"holder_name": string,"id": string,"public_title": Json,"published": boolean,"record_date": string,"record_id": string,"registered_at": string,"status": Database["public"]['Enums']["record_status"],"status_changed_at": string,"total_count": number
            }[]
                           },
"redact_request_audit":
{ Args: { "p_ids": (string)[] }; Returns: undefined
                           },
"redispatch_undelivered":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"refundable_status":
{ Args: { "s": Database["public"]['Enums']["application_status"] }; Returns: boolean
                           },
"register_evidence_version":
{ Args: { "p_file": string,"p_file_name": string,"p_mime": string,"p_sha256": string,"p_size": number,"p_storage_path": string,"p_uploaded_by": string }; Returns: {
              "created_at": string,
"evidence_file_id": string,
"file_name": string,
"id": string,
"mime_type": string,
"sha256": string,
"size_bytes": number,
"storage_path": string,
"uploaded_by": string,
"version": number
            }
                          SetofOptions: {
        from: "*"
        to: "evidence_versions"
        isOneToOne: true
        isSetofReturn: false
      } },
"register_push_token":
{ Args: { "p_platform": string,"p_token": string }; Returns: undefined
                           },
"request_additional_evidence":
{ Args: { "p_app": string,"p_due_at"?: string,"p_message": string }; Returns: {
              "application_id": string,
"created_at": string,
"due_at": string | null,
"id": string,
"message": string,
"reminded_at": string | null,
"requested_by": string,
"resolved_at": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "evidence_requests"
        isOneToOne: true
        isSetofReturn: false
      } },
"request_ip":
{ Args: Record<PropertyKey, never>; Returns: unknown
                           },
"require_finance":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"require_super_admin":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"retention_apply":
{ Args: { "p_application_ids": (string)[] }; Returns: Json
                           },
"retention_closed_ok":
{ Args: { "p_app": string }; Returns: boolean
                           },
"retention_dispatch":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"retention_draft_ok":
{ Args: { "p_app": string }; Returns: boolean
                           },
"retention_due_closed":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"retention_due_drafts":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"retention_due_files":
{ Args: Record<PropertyKey, never>; Returns: {
              "application_id": string,"path": string
            }[]
                           },
"retention_settings":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"rule_drafts_affected":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"rule_version_publish":
{ Args: { "p_id": string }; Returns: number
                           },
"rule_version_save":
{ Args: { "p_body": Json,"p_id": string,"p_version": string }; Returns: {
              "body": NonNullable<Json>,
"id": string,
"published_at": string | null,
"version": string
            }
                          SetofOptions: {
        from: "*"
        to: "rule_versions"
        isOneToOne: true
        isSetofReturn: false
      } },
"search_public_records":
{ Args: { "p_query": string }; Returns: {
              "category_name": Json,"category_slug": string,"certificate_number": string,"country_code": string,"holder_name": string,"id": string,"location": string,"matched_certificate": string,"matched_revoked": boolean,"public_summary": Json,"public_title": Json,"record_date": string,"record_id": string,"registered_at": string,"result": string,"status": Database["public"]['Enums']["record_status"],"status_changed_at": string
            }[]
                           },
"send_evidence_due_reminders":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"set_record_request_status":
{ Args: { "p_id": string,"p_note"?: string,"p_status": Database["public"]['Enums']["request_status"] }; Returns: {
              "age": number | null,
"anonymised_at": string | null,
"applicant_id": string,
"created_at": string,
"description": string,
"email": string,
"first_name": string,
"guardian_consent": boolean,
"guardian_name": string | null,
"guardian_phone": string | null,
"id": string,
"inbox_emailed_at": string | null,
"last_name": string,
"phone": string,
"staff_note": string | null,
"status": Database["public"]['Enums']["request_status"],
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "record_requests"
        isOneToOne: true
        isSetofReturn: false
      } },
"set_record_status":
{ Args: { "p_reason": string,"p_record_pk": string,"p_status": Database["public"]['Enums']["record_status"] }; Returns: {
              "application_id": string,
"category_id": string | null,
"country_code": string | null,
"date_text": string | null,
"holder_name": string,
"id": string,
"location": string | null,
"photo_path": string | null,
"public_summary": NonNullable<Json>,
"public_title": NonNullable<Json>,
"published": boolean,
"record_date": string | null,
"record_id": string,
"registered_at": string,
"result": string | null,
"status": Database["public"]['Enums']["record_status"],
"status_changed_at": string,
"status_reason": string | null,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "records"
        isOneToOne: true
        isSetofReturn: false
      } },
"settings_update":
{ Args: { "p_key": string,"p_value": Json }; Returns: undefined
                           },
"staff_apply_roles":
{ Args: { "p_actor": string,"p_add_only": boolean,"p_country": string,"p_roles": (Database["public"]['Enums']["staff_role"])[],"p_user": string }; Returns: (Database["public"]['Enums']["staff_role"])[]
                           },
"staff_bucket":
{ Args: { "p_assigned": string,"p_is_admin": boolean,"p_is_committee": boolean,"p_is_expert": boolean,"p_latest": Database["public"]['Enums']["review_recommendation"],"p_status": Database["public"]['Enums']["application_status"],"p_uid": string,"p_voted": boolean }; Returns: string
                           },
"staff_buckets_for":
{ Args: { "p_admin": boolean,"p_committee": boolean,"p_expert": boolean }; Returns: (string)[]
                           },
"staff_directory":
{ Args: Record<PropertyKey, never>; Returns: {
              "country_code": string,"email": string,"full_name": string,"has_password": boolean,"invited_at": string,"last_sign_in_at": string,"mfa_enabled": boolean,"open_cases": number,"roles": (Database["public"]['Enums']["staff_role"])[],"user_id": string
            }[]
                           },
"staff_queue":
{ Args: { "p_bucket": string,"p_filters"?: Json,"p_limit"?: number,"p_offset"?: number }; Returns: {
              "application_number": string,"assigned_expert_id": string,"category_name": Json,"country_code": string,"days_in_review": number,"evidence_assessed": number,"evidence_total": number,"expert_name": string,"holder_name": string,"id": string,"latest_recommendation": Database["public"]['Enums']["review_recommendation"],"next_due_at": string,"status": Database["public"]['Enums']["application_status"],"submitted_at": string,"title": string,"total_count": number,"updated_at": string
            }[]
                           },
"staff_queue_counts":
{ Args: Record<PropertyKey, never>; Returns: {
              "bucket": string,"count": number
            }[]
                           },
"staff_set_roles":
{ Args: { "p_country": string,"p_roles": (Database["public"]['Enums']["staff_role"])[],"p_user": string }; Returns: (Database["public"]['Enums']["staff_role"])[]
                           },
"submit_expert_review":
{ Args: { "p_app": string,"p_assessment": string,"p_recommendation": Database["public"]['Enums']["review_recommendation"] }; Returns: {
              "application_id": string,
"assessment": string,
"created_at": string,
"expert_id": string,
"id": string,
"recommendation": Database["public"]['Enums']["review_recommendation"]
            }
                          SetofOptions: {
        from: "*"
        to: "expert_reviews"
        isOneToOne: true
        isSetofReturn: false
      } },
"submit_record_request":
{ Args: { "p_age": number,"p_description": string,"p_email": string,"p_first_name": string,"p_guardian_consent"?: boolean,"p_guardian_name"?: string,"p_guardian_phone"?: string,"p_last_name": string,"p_phone": string }; Returns: {
              "age": number | null,
"anonymised_at": string | null,
"applicant_id": string,
"created_at": string,
"description": string,
"email": string,
"first_name": string,
"guardian_consent": boolean,
"guardian_name": string | null,
"guardian_phone": string | null,
"id": string,
"inbox_emailed_at": string | null,
"last_name": string,
"phone": string,
"staff_note": string | null,
"status": Database["public"]['Enums']["request_status"],
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "record_requests"
        isOneToOne: true
        isSetofReturn: false
      } },
"transition_application":
{ Args: { "p_app": string,"p_reason"?: string,"p_to": Database["public"]['Enums']["application_status"] }; Returns: {
              "applicant_id": string,
"application_number": string | null,
"assigned_expert_id": string | null,
"category_id": string | null,
"city": string | null,
"country_code": string | null,
"created_at": string,
"current_step": number,
"declaration_accepted_at": string | null,
"description": string | null,
"holder_name": string | null,
"id": string,
"measurement_unit": string | null,
"measurement_value": number | null,
"organization_id": string | null,
"precheck_result": Json | null,
"previous_record_id": string | null,
"previous_record_note": string | null,
"record_date": string | null,
"rules_accepted_at": string | null,
"rules_version_id": string | null,
"status": Database["public"]['Enums']["application_status"],
"submitted_at": string | null,
"title": string | null,
"updated_at": string,
"venue": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "applications"
        isOneToOne: true
        isSetofReturn: false
      } },
"witness_invite_details":
{ Args: { "p_token_hash": string }; Returns: Json
                           },
"witness_is_invited":
{ Args: { "p_witness": string }; Returns: boolean
                           },
"witness_statement_audit":
{ Args: { "p_witness": string }; Returns: {
              "id_last4": string,"ip": unknown,"signed_at": string,"user_agent": string
            }[]
                           }
          }
          Enums: {
            "applicant_type": "individual"|"organization","application_status": "draft"|"submitted"|"pre_check"|"under_review"|"additional_evidence"|"committee_review"|"approved"|"rejected"|"appeal"|"certified"|"withdrawn","committee_vote": "approve"|"reject"|"abstain","consent_purpose": "pd_processing"|"public_registry","evidence_status": "uploaded"|"processing"|"accepted"|"rejected"|"superseded","evidence_type": "video"|"photo"|"document"|"protocol"|"other","payment_status": "pending"|"paid"|"failed"|"refunded","record_status": "verified"|"active"|"updated"|"superseded"|"cancelled","request_status": "unseen"|"in_review"|"accepted"|"rejected","review_recommendation": "approve"|"reject"|"committee","staff_role": "expert"|"committee"|"country_officer"|"finance"|"super_admin","witness_status": "pending"|"verified"|"declined"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "applicant_type": ["individual", "organization"],"application_status": ["draft", "submitted", "pre_check", "under_review", "additional_evidence", "committee_review", "approved", "rejected", "appeal", "certified", "withdrawn"],"committee_vote": ["approve", "reject", "abstain"],"consent_purpose": ["pd_processing", "public_registry"],"evidence_status": ["uploaded", "processing", "accepted", "rejected", "superseded"],"evidence_type": ["video", "photo", "document", "protocol", "other"],"payment_status": ["pending", "paid", "failed", "refunded"],"record_status": ["verified", "active", "updated", "superseded", "cancelled"],"request_status": ["unseen", "in_review", "accepted", "rejected"],"review_recommendation": ["approve", "reject", "committee"],"staff_role": ["expert", "committee", "country_officer", "finance", "super_admin"],"witness_status": ["pending", "verified", "declined"]
          }
        }
} as const
