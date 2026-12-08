import re
from datetime import datetime
from typing import Optional, Dict, Any, List
from pydantic import BaseModel, Field, field_validator, model_validator, ConfigDict
from backend.app.core.languages import LANGUAGE_PATTERN

EMAIL_REGEX = re.compile(r"^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$")

def normalize_phone_number(phone: str, country_code: str = "+91") -> str:
    cleaned = re.sub(r"[^\d+]", "", phone.strip())
    if not cleaned:
        raise ValueError("Phone number cannot be empty.")
    
    # If already formatted with '+', validate length
    if cleaned.startswith("+"):
        digits = cleaned[1:]
        if len(digits) < 7 or len(digits) > 15:
            raise ValueError("Invalid international phone number format. Must have between 7 and 15 digits.")
        return cleaned

    # Check if starts with country code without plus (e.g. 919876543210)
    cc_digits = re.sub(r"\D", "", country_code)
    if cc_digits and cleaned.startswith(cc_digits) and len(cleaned) == len(cc_digits) + 10:
        return f"+{cleaned}"

    # 10 digits mobile number
    if len(cleaned) == 10 and cleaned.isdigit():
        prefix = country_code if country_code.startswith("+") else f"+{country_code}"
        return f"{prefix}{cleaned}"

    # 11 digits starting with 0
    if len(cleaned) == 11 and cleaned.startswith("0"):
        prefix = country_code if country_code.startswith("+") else f"+{country_code}"
        return f"{prefix}{cleaned[1:]}"

    # General digit fallback
    if 7 <= len(cleaned) <= 15:
        prefix = country_code if country_code.startswith("+") else f"+{country_code}"
        return f"{prefix}{cleaned}"

    raise ValueError("Invalid phone number format. Provide a valid 10-digit mobile number or standard international E.164 phone format.")

# Backward compatibility alias
normalize_indian_phone = normalize_phone_number

class SharedProfileInfo(BaseModel):
    full_name: str
    preferred_language: str
    is_registered: bool = True

    model_config = ConfigDict(from_attributes=True)

class ContactCreate(BaseModel):
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    name: Optional[str] = None
    full_name: Optional[str] = None
    phone: Optional[str] = None
    phone_number: Optional[str] = None
    country_calling_code: Optional[str] = "+91"
    email: Optional[str] = None
    company: Optional[str] = None
    organization: Optional[str] = None
    country: Optional[str] = "India"
    street_address: Optional[str] = None
    city: Optional[str] = None
    zip_code: Optional[str] = None
    notes: Optional[str] = None
    private_contact: bool = False
    relationship_type: Optional[str] = "personal"
    relationship: Optional[str] = None
    preferred_language: str = Field(default="en", pattern=LANGUAGE_PATTERN)
    inbound_handling: str = Field(default="default", pattern="^(default|ai_speak|forward_owner|voicemail)$")

    @model_validator(mode="before")
    @classmethod
    def check_and_normalize(cls, data: Any) -> Any:
        if isinstance(data, dict):
            # Resolve first and last name
            f_name = (data.get("first_name") or "").strip()
            l_name = (data.get("last_name") or "").strip()
            raw_name = (data.get("name") or data.get("full_name") or "").strip()

            if not f_name and not l_name:
                if not raw_name:
                    raise ValueError("First Name and Last Name (or contact name) are required.")
                parts = raw_name.split(" ", 1)
                f_name = parts[0]
                l_name = parts[1] if len(parts) > 1 else ""

            resolved_full = f"{f_name} {l_name}".strip()
            data["first_name"] = f_name
            data["last_name"] = l_name
            data["name"] = resolved_full
            data["full_name"] = resolved_full

            # Resolve phone
            raw_phone = (data.get("phone") or data.get("phone_number") or "").strip()
            if not raw_phone:
                raise ValueError("Contact phone number is required.")
            cc = data.get("country_calling_code") or "+91"
            norm_phone = normalize_phone_number(raw_phone, cc)
            data["phone"] = norm_phone
            data["phone_number"] = norm_phone

            # Resolve email
            email_val = data.get("email")
            if email_val and str(email_val).strip():
                cleaned_email = str(email_val).strip().lower()
                if not EMAIL_REGEX.match(cleaned_email):
                    raise ValueError("Invalid email address format.")
                data["email"] = cleaned_email
            else:
                data["email"] = None

            # Resolve company / organization
            comp = (data.get("company") or data.get("organization") or "").strip()
            data["company"] = comp if comp else None
            data["organization"] = comp if comp else None

            # Resolve relationship
            rel = data.get("relationship") or data.get("relationship_type") or "personal"
            data["relationship_type"] = rel
            data["relationship"] = rel

            # Resolve country
            if not data.get("country"):
                data["country"] = "India"
            if not data.get("country_calling_code"):
                data["country_calling_code"] = "+91"

        return data

class ContactUpdate(BaseModel):
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    name: Optional[str] = None
    full_name: Optional[str] = None
    phone: Optional[str] = None
    phone_number: Optional[str] = None
    country_calling_code: Optional[str] = None
    email: Optional[str] = None
    company: Optional[str] = None
    organization: Optional[str] = None
    country: Optional[str] = None
    street_address: Optional[str] = None
    city: Optional[str] = None
    zip_code: Optional[str] = None
    notes: Optional[str] = None
    private_contact: Optional[bool] = None
    relationship_type: Optional[str] = None
    relationship: Optional[str] = None
    preferred_language: Optional[str] = Field(None, pattern=LANGUAGE_PATTERN)
    inbound_handling: Optional[str] = Field(None, pattern="^(default|ai_speak|forward_owner|voicemail)$")

    @model_validator(mode="before")
    @classmethod
    def check_update(cls, data: Any) -> Any:
        if isinstance(data, dict):
            # Sync first & last name
            f_name = data.get("first_name")
            l_name = data.get("last_name")
            if f_name is not None or l_name is not None:
                current_f = f_name or ""
                current_l = l_name or ""
                combined = f"{current_f} {current_l}".strip()
                if combined:
                    data["name"] = combined
                    data["full_name"] = combined
            elif "name" in data and data["name"]:
                parts = data["name"].strip().split(" ", 1)
                data["first_name"] = parts[0]
                data["last_name"] = parts[1] if len(parts) > 1 else ""
                data["full_name"] = data["name"]

            # Phone update
            raw_phone = data.get("phone") or data.get("phone_number")
            if raw_phone:
                cc = data.get("country_calling_code") or "+91"
                norm = normalize_phone_number(raw_phone, cc)
                data["phone"] = norm
                data["phone_number"] = norm

            # Company update
            if "company" in data and "organization" not in data:
                data["organization"] = data["company"]
            elif "organization" in data and "company" not in data:
                data["company"] = data["organization"]

            # Relationship update
            if "relationship" in data and "relationship_type" not in data:
                data["relationship_type"] = data["relationship"]

            # Email update
            if "email" in data:
                val = data["email"]
                if val and str(val).strip():
                    cleaned_email = str(val).strip().lower()
                    if not EMAIL_REGEX.match(cleaned_email):
                        raise ValueError("Invalid email address format.")
                    data["email"] = cleaned_email
                else:
                    data["email"] = None

        return data

class ContactResponse(BaseModel):
    id: int
    contact_id: int
    user_id: int
    owner_user_id: int
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    name: str
    full_name: str
    phone: str
    phone_number: str
    country_calling_code: Optional[str] = "+91"
    email: Optional[str] = None
    company: Optional[str] = None
    organization: Optional[str] = None
    country: Optional[str] = "India"
    street_address: Optional[str] = None
    city: Optional[str] = None
    zip_code: Optional[str] = None
    notes: Optional[str] = None
    private_contact: bool = False
    relationship_type: str = "personal"
    relationship: str = "personal"
    preferred_language: str = "en"
    inbound_handling: str = "default"
    created_at: datetime
    updated_at: datetime
    shared_profile: Optional[SharedProfileInfo] = None

    model_config = ConfigDict(from_attributes=True)

class BulkContactImportRequest(BaseModel):
    contacts: List[ContactCreate]

class BulkContactImportResponse(BaseModel):
    imported_count: int
    skipped_duplicates_count: int
    contacts: List[ContactResponse]
