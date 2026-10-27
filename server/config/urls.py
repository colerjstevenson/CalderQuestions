from django.urls import path, re_path
from library import views

urlpatterns = [
    path("api/session/", views.session),
    path("api/login/", views.sign_in),
    path("api/logout/", views.sign_out),
    path("api/questions/", views.questions),
    path("api/questions/<uuid:record_id>/", views.question),
    path("api/attachments/<uuid:record_id>/", views.attachment),
    re_path(r"^api(?:/.*)?$", views.api_not_found),
    re_path(r"^(?P<path>.*)$", views.frontend),
]
