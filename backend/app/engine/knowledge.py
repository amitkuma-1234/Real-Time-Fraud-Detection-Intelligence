"""Reference data. Small, curated and versioned with the code."""
from __future__ import annotations

# Quotes were read from the live pages on 2026-12-31.
REFERENCES: dict[str, dict[str, str]] = {
    "ftc_job_scams": {
        "title": "Job Scams", "publisher": "US Federal Trade Commission", "published": "March 2023",
        "url": "https://consumer.ftc.gov/articles/job-scams",
        "quote": "Honest employers, including the federal government, will never ask you to pay to get a job.",
        "read_on": "2026-12-31"},
    "ic3_task_scams": {
        "title": "Scammers Defraud Individuals via Work-From-Home Scams", "publisher": "FBI Internet Crime Complaint Center",
        "published": "4 June 2024", "url": "https://www.ic3.gov/PSA/2024/PSA240604",
        "quote": "You are directed to make cryptocurrency payments to your employer as part of a job.",
        "read_on": "2026-12-31"},
}

# Employers often impersonated, with domains they operate. Used to spot a claimed
# brand on somebody else's domain. Maintained by hand: absence means nothing.
BRANDS: dict[str, tuple[str, ...]] = {
    "infosys": ("infosys.com", "infosysbpm.com"), "tcs": ("tcs.com",), "tata consultancy services": ("tcs.com",),
    "wipro": ("wipro.com",), "hcltech": ("hcltech.com", "hcl.com"), "tech mahindra": ("techmahindra.com",),
    "cognizant": ("cognizant.com",), "accenture": ("accenture.com",), "capgemini": ("capgemini.com",),
    "deloitte": ("deloitte.com",), "pwc": ("pwc.com",), "kpmg": ("kpmg.com",), "ibm": ("ibm.com",),
    "google": ("google.com",), "microsoft": ("microsoft.com",), "amazon": ("amazon.com", "amazon.jobs", "amazon.in", "amazon.co.uk"),
    "meta": ("meta.com", "metacareers.com", "facebook.com"), "apple": ("apple.com",), "netflix": ("netflix.com",),
    "oracle": ("oracle.com",), "salesforce": ("salesforce.com",), "adobe": ("adobe.com",), "flipkart": ("flipkart.com",),
    "reliance": ("ril.com", "relianceretail.com", "jio.com"), "tata": ("tata.com", "tcs.com", "tatamotors.com", "tatasteel.com"),
    "hdfc bank": ("hdfcbank.com",), "icici bank": ("icicibank.com",), "axis bank": ("axisbank.com",),
    "indigo": ("goindigo.in",), "air india": ("airindia.com",), "larsen toubro": ("larsentoubro.com",),
    "linkedin": ("linkedin.com",), "indeed": ("indeed.com",), "naukri": ("naukri.com",), "walmart": ("walmart.com",),
    "tesla": ("tesla.com",), "siemens": ("siemens.com",), "bosch": ("bosch.com", "bosch.in"), "samsung": ("samsung.com",),
    "unilever": ("unilever.com",), "nestle": ("nestle.com",), "zomato": ("zomato.com",), "swiggy": ("swiggy.com", "swiggy.in"),
}

FREE_MAIL = {"gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "yahoo.co.in",
             "yahoo.in", "ymail.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "zoho.com", "zohomail.in",
             "rediffmail.com", "gmx.com", "mail.com", "yandex.com", "tutanota.com"}
DISPOSABLE = {"mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "temp-mail.org", "yopmail.com",
              "trashmail.com", "sharklasers.com", "getnada.com", "maildrop.cc", "dispostable.com", "throwawaymail.com"}
SHORTENERS = {"bit.ly", "tinyurl.com", "t.co", "goo.gl", "is.gd", "cutt.ly", "rb.gy", "ow.ly", "buff.ly", "shorturl.at", "tiny.cc", "rebrand.ly", "s.id"}
# Hosts where anyone can publish; the brand in the path or subdomain proves nothing.
OPEN_HOSTS = {"blogspot.com", "wixsite.com", "weebly.com", "web.app", "firebaseapp.com", "netlify.app", "vercel.app", "github.io",
              "glitch.me", "000webhostapp.com", "pages.dev", "workers.dev", "godaddysites.com", "square.site", "webflow.io",
              "wordpress.com", "carrd.co", "ngrok-free.app", "trycloudflare.com"}
FORM_HOSTS = ("docs.google.com/forms", "forms.gle", "jotform.com", "typeform.com")
# Applicant-tracking systems legitimately host other companies' jobs.
JOB_PLATFORMS = {"greenhouse.io", "lever.co", "myworkdayjobs.com", "workday.com", "smartrecruiters.com", "ashbyhq.com", "icims.com",
                 "bamboohr.com", "workable.com", "successfactors.com", "taleo.net", "linkedin.com", "indeed.com", "naukri.com",
                 "glassdoor.com", "wellfound.com", "internshala.com", "foundit.in", "zohorecruit.com", "darwinbox.in", "keka.com",
                 "hackerrank.com", "codility.com", "zoom.us", "microsoft.com", "google.com", "calendly.com"}
RISKY_TLDS = {"top", "xyz", "icu", "click", "buzz", "cyou", "cfd", "sbs", "tk", "ml", "ga", "cf", "gq", "rest", "monster", "vip", "loan", "zip", "mov"}
RECRUIT_WORDS = ("career", "careers", "job", "jobs", "hr", "hiring", "recruit", "recruitment", "recruiter", "talent", "offer", "offers",
                 "joining", "onboarding", "interview", "placement", "apply", "official", "india", "global", "group", "team", "corp", "work")
