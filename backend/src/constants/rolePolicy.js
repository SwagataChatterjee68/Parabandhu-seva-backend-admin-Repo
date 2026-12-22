// Application role policy (approved decision D1).
//
// The list of roles that EXIST comes from the `roles` table at runtime.
// This file only describes HOW each existing role_key may be obtained.
// A role found in the database but not listed here is treated as
// "not self-requestable" (safe default) until a policy is added.
//
// Table and column names below are constants from database/schema.sql -
// they are never taken from user input.

const PROFILE_ROLES = {
  SERVICE_PROVIDER: {
    table: 'provider_profiles',
    statusColumn: 'verification_status',
    suspendedValue: 'SUSPENDED',
    fields: {
      headline: { column: 'headline', required: false, type: 'string', max: 180 },
      bio: { column: 'bio', required: false, type: 'text', max: 5000 },
      experienceYears: { column: 'experience_years', required: false, type: 'integer', min: 0, max: 80 },
      // "Become Service Provider" form (migration 20261215153730_provider_application_details).
      fullName: { column: 'display_name', required: false, type: 'string', max: 150 },
      phone: { column: 'contact_phone', required: false, type: 'phone' },
      // Must be an ACTIVE category of type SERVICE (checked in providerApplication.service).
      serviceCategoryId: { column: 'service_category_id', required: false, type: 'id' },
      // ACTIVE + published Service Catalog entries of that category. No column:
      // stored in provider_requested_services.
      servicePublicIds: { column: null, required: false, type: 'publicIdList', maxItems: 50 },
      serviceArea: { column: 'service_area', required: false, type: 'string', max: 255 },
      visitCharge: { column: 'visit_charge', required: false, type: 'money' },
      address: { column: 'address', required: false, type: 'string', max: 500 },
      availableTimings: { column: 'available_timings', required: false, type: 'string', max: 255 },
      // Provider Base Location (Phase 6.9, migration 20261217063640_provider_coverage).
      // baseLatitude + baseLongitude go together (checked in providerApplication.service).
      baseLatitude: { column: 'base_latitude', required: false, type: 'latitude' },
      baseLongitude: { column: 'base_longitude', required: false, type: 'longitude' },
      baseLocality: { column: 'base_locality', required: false, type: 'string', max: 150 },
      baseCity: { column: 'base_city', required: false, type: 'string', max: 100 },
      baseDistrict: { column: 'base_district', required: false, type: 'string', max: 100 },
      baseState: { column: 'base_state', required: false, type: 'string', max: 100 },
      basePostalCode: { column: 'base_postal_code', required: false, type: 'postalCode' },
      baseCountryCode: { column: 'base_country_code', required: false, type: 'countryCode' },
      // Coverage radius per selected service: [{ servicePublicId, coverageRadiusKm }]. No
      // column: stored in provider_requested_services.coverage_radius_km.
      serviceCoverage: { column: null, required: false, type: 'serviceCoverageList', maxItems: 50 },
    },
  },
  SELLER: {
    table: 'seller_profiles',
    statusColumn: 'verification_status',
    suspendedValue: 'SUSPENDED',
    fields: {
      businessName: { column: 'business_name', required: true, type: 'string', max: 180 },
      businessAddress: { column: 'business_address', required: false, type: 'text', max: 1000 },
    },
  },
  EMPLOYER: {
    table: 'employer_profiles',
    statusColumn: 'verification_status',
    // employer_profiles.verification_status has no SUSPENDED value in the schema,
    // so suspending an employer sets REJECTED.
    suspendedValue: 'REJECTED',
    fields: {
      companyName: { column: 'company_name', required: true, type: 'string', max: 180 },
      companyDescription: { column: 'company_description', required: false, type: 'text', max: 5000 },
      websiteUrl: { column: 'website_url', required: false, type: 'url', max: 500 },
    },
  },
  DOCTOR: {
    table: 'doctor_profiles',
    statusColumn: 'verification_status',
    suspendedValue: 'SUSPENDED',
    fields: {
      specialization: { column: 'specialization', required: true, type: 'string', max: 150 },
      qualification: { column: 'qualification', required: false, type: 'string', max: 255 },
      registrationNo: { column: 'registration_no', required: true, type: 'string', max: 120, unique: true },
      clinicName: { column: 'clinic_name', required: false, type: 'string', max: 180 },
      consultationFee: { column: 'consultation_fee', required: false, type: 'money' },
    },
  },
  ADVOCATE: {
    table: 'advocate_profiles',
    statusColumn: 'verification_status',
    suspendedValue: 'SUSPENDED',
    fields: {
      practiceArea: { column: 'practice_area', required: true, type: 'string', max: 180 },
      qualification: { column: 'qualification', required: false, type: 'string', max: 255 },
      barRegistrationNo: { column: 'bar_registration_no', required: true, type: 'string', max: 120, unique: true },
      courtName: { column: 'court_name', required: false, type: 'string', max: 180 },
      consultationFee: { column: 'consultation_fee', required: false, type: 'money' },
    },
  },
  RIDER: {
    table: 'rider_profiles',
    statusColumn: 'verification_status',
    suspendedValue: 'SUSPENDED',
    fields: {
      vehicleType: { column: 'vehicle_type', required: true, type: 'enum', values: ['BICYCLE', 'MOTORCYCLE', 'CAR', 'VAN', 'OTHER'] },
      vehicleNumber: { column: 'vehicle_number', required: false, type: 'string', max: 40 },
    },
  },
};

const ROLE_POLICY = {
  CUSTOMER: { selfRequestable: false, autoAssigned: true, approvalRequired: false, profile: null },
  JOB_SEEKER: { selfRequestable: true, autoAssigned: false, approvalRequired: false, profile: null },
  RESTAURANT_OWNER: {
    selfRequestable: true,
    autoAssigned: false,
    approvalRequired: false,
    profile: null,
    note: 'Each restaurant must be approved separately before it is visible.',
  },
  SERVICE_PROVIDER: { selfRequestable: true, autoAssigned: false, approvalRequired: true, profile: PROFILE_ROLES.SERVICE_PROVIDER },
  SELLER: { selfRequestable: true, autoAssigned: false, approvalRequired: true, profile: PROFILE_ROLES.SELLER },
  EMPLOYER: { selfRequestable: true, autoAssigned: false, approvalRequired: true, profile: PROFILE_ROLES.EMPLOYER },
  DOCTOR: { selfRequestable: true, autoAssigned: false, approvalRequired: true, profile: PROFILE_ROLES.DOCTOR },
  ADVOCATE: { selfRequestable: true, autoAssigned: false, approvalRequired: true, profile: PROFILE_ROLES.ADVOCATE },
  RIDER: { selfRequestable: true, autoAssigned: false, approvalRequired: true, profile: PROFILE_ROLES.RIDER },
};

const UNKNOWN_ROLE_POLICY = { selfRequestable: false, autoAssigned: false, approvalRequired: true, profile: null };

const getRolePolicy = (roleKey) => ROLE_POLICY[roleKey] || UNKNOWN_ROLE_POLICY;

module.exports = { ROLE_POLICY, PROFILE_ROLES, getRolePolicy };
