from django.urls import path, re_path
from library import cleanup, cleanup_files, question_detail, views

urlpatterns = [
    path("api/session/", views.session),
    path("api/login/", views.sign_in),
    path("api/logout/", views.sign_out),
    path("api/questions/", views.questions),
    path("api/questions/<uuid:record_id>/", views.question),
    path("api/attachments/<uuid:record_id>/", views.attachment),
    path("api/cleanup/", cleanup.workspace_view),
    path("api/cleanup/media/<uuid:record_id>/<int:index>/", cleanup.raw_media),
    path("api/cleanup/upload/", cleanup_files.upload),
    path("api/cleanup/question-save/", question_detail.save_detail),
    path("api/cleanup/attachments/<uuid:record_id>/", cleanup_files.attachment),
    re_path(r"^api(?:/.*)?$", views.api_not_found),
    re_path(r"^(?P<path>.*)$", views.frontend),
]
